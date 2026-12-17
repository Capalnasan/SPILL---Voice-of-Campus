import {
  issueCategories,
  type CampusIssue,
  type CampusIssueReport,
  type IssueAnonymousExample,
  type IssueImprovementSignal,
  type IssueReportCategoryRow,
  type IssueWeeklyBucket,
} from "@/lib/campus-issues";
import { postCategoryToTopic } from "@/lib/post-topics";
import { getDatabase } from "@/server/db";

type CategoryAggregateRow = {
  category: CampusIssue["category"];
  total: number;
  resolved: number;
  open: number;
  previous_total: number;
};

type ExampleRow = {
  category: CampusIssue["category"];
  title: string;
  details: string;
  status: CampusIssue["status"];
};

type WeeklyTrendRow = {
  week_start: string;
  total: number;
  resolved: number;
};

type ImprovementRow = {
  category: CampusIssue["category"];
  title: string;
  status: CampusIssue["status"];
  note: string;
};

type ResponseRow = {
  avg_response_hours: number | null;
};

type FeedCategoryRow = {
  category: string;
  count: number;
};

function makeExcerpt(details: string): string {
  const clean = details.trim().replace(/\s+/g, " ");
  if (clean.length <= 160) return clean;
  const sliced = clean.slice(0, 157);
  const lastSpace = sliced.lastIndexOf(" ");
  const base = lastSpace > 100 ? sliced.slice(0, lastSpace) : sliced;
  return `${base.trimEnd()}...`;
}

export function issuePeriodStart(period: "week" | "month", now = new Date()) {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), period === "month" ? 1 : now.getUTCDate()));
  if (period === "week") start.setUTCDate(start.getUTCDate() - (start.getUTCDay() + 6) % 7);
  return start;
}

export async function buildCampusIssueReport(
  period: "week" | "month",
  sensitiveAccess: boolean,
): Promise<CampusIssueReport> {
  const db = getDatabase();
  const now = new Date();
  const currentStart = issuePeriodStart(period, now);
  const previousStart = new Date(currentStart);
  if (period === "week") previousStart.setUTCDate(previousStart.getUTCDate() - 7);
  else previousStart.setUTCMonth(previousStart.getUTCMonth() - 1);
  const previousEnd = new Date(Math.min(+currentStart, +previousStart + (+now - +currentStart)));
  const currentWeek = issuePeriodStart("week", now);
  const weekStarts = [3, 2, 1, 0].map((ago) => new Date(+currentWeek - ago * 7 * 86_400_000));
  const dateLabel = db.engine === "mariadb" ? "DATE_FORMAT(w.week_start, '%Y-%m-%d')" : "to_char(w.week_start, 'YYYY-MM-DD')";
  const endOfWeek = db.engine === "mariadb" ? "w.week_start + INTERVAL 1 WEEK" : "w.week_start + interval '1 week'";
  const ageInHours = db.engine === "mariadb"
    ? "TIMESTAMPDIFF(MICROSECOND, i.created_at, first_update.first_at) / 3600000000.0"
    : "extract(epoch FROM (first_update.first_at - i.created_at)) / 3600.0";

  const [categoryResult, examplesResult, trendResult, improvementsResult, responseResult, feedCategoryResult] = await Promise.all([
    db.query<CategoryAggregateRow>(
      `SELECT
        i.category,
        count(CASE WHEN i.created_at >= $1 THEN 1 END)::int AS total,
        count(CASE WHEN i.created_at >= $1 AND i.status = 'resolved' THEN 1 END)::int AS resolved,
        count(CASE WHEN i.created_at >= $1 AND i.status IN ('submitted', 'in_review') THEN 1 END)::int AS "open",
        count(CASE WHEN i.created_at < $3 THEN 1 END)::int AS previous_total
      FROM spill_campus_issue i
      WHERE ($4 OR NOT i."sensitive")
        AND i.created_at >= $2
      GROUP BY i.category`,
      [currentStart, previousStart, previousEnd, sensitiveAccess],
    ),
    db.query<ExampleRow>(
      `SELECT category, title, details, status
      FROM spill_campus_issue
      WHERE created_at >= $1
        AND NOT "sensitive"
      ORDER BY created_at DESC, id DESC
      LIMIT 5`,
      [currentStart],
    ),
    db.query<WeeklyTrendRow>(
      `WITH weeks AS (
        SELECT $1::timestamptz AS week_start UNION ALL SELECT $2::timestamptz
        UNION ALL SELECT $3::timestamptz UNION ALL SELECT $4::timestamptz
      )
      SELECT
        ${dateLabel} AS week_start,
        count(i.id)::int AS total,
        count(CASE WHEN i.status = 'resolved' THEN i.id END)::int AS resolved
      FROM weeks w
      LEFT JOIN spill_campus_issue i
        ON i.created_at >= w.week_start
        AND i.created_at < ${endOfWeek}
        AND ($5 OR NOT i."sensitive")
      GROUP BY w.week_start
      ORDER BY w.week_start ASC`,
      [...weekStarts, sensitiveAccess],
    ),
    db.query<ImprovementRow>(
      `SELECT i.category, i.title, i.status, latest.note
      FROM spill_campus_issue i
      JOIN spill_campus_issue_update latest ON latest.id = (
        SELECT u.id
        FROM spill_campus_issue_update u
        WHERE u.issue_id = i.id
        ORDER BY u.id DESC
        LIMIT 1
      )
      WHERE i.updated_at >= $1
        AND NOT i."sensitive"
        AND trim(latest.note) <> ''
      ORDER BY i.updated_at DESC, i.id DESC
      LIMIT 5`,
      [currentStart],
    ),
    db.query<ResponseRow>(
      `SELECT round(avg(${ageInHours}), 1) AS avg_response_hours
      FROM spill_campus_issue i
      JOIN (
        SELECT issue_id, min(u.created_at) AS first_at
        FROM spill_campus_issue_update u
        GROUP BY issue_id
      ) first_update ON first_update.issue_id = i.id
      WHERE i.created_at >= $1
        AND ($2 OR NOT i."sensitive")`,
      [currentStart, sensitiveAccess],
    ),
    db.query<FeedCategoryRow>(
      `SELECT category, count(*)::int AS count
      FROM spill_post
      WHERE deleted_at IS NULL
        AND created_at >= $1
      GROUP BY category
      ORDER BY count DESC, category ASC`,
      [currentStart],
    ),
  ]);

  const byCategoryMap = new Map(categoryResult.rows.map((row) => [row.category, row]));
  const byCategory: IssueReportCategoryRow[] = issueCategories.map((category) => {
    const row = byCategoryMap.get(category);
    const total = row?.total ?? 0;
    const resolved = row?.resolved ?? 0;
    const open = row?.open ?? 0;
    const previousTotal = row?.previous_total ?? 0;
    return {
      category,
      total,
      resolved,
      open,
      previousTotal,
      delta: total - previousTotal,
    };
  });

  const total = byCategory.reduce((sum, row) => sum + row.total, 0);
  const resolved = byCategory.reduce((sum, row) => sum + row.resolved, 0);
  const open = byCategory.reduce((sum, row) => sum + row.open, 0);
  const resolutionRate = total > 0 ? Math.round((resolved / total) * 100) : 0;

  const frequentProblems = byCategory
    .filter((row) => row.total > 0)
    .sort((a, b) => b.total - a.total || b.open - a.open)
    .slice(0, 3);

  const emergingConcerns = byCategory
    .filter((row) => row.delta > 0 || row.open >= 2)
    .sort((a, b) => b.delta - a.delta || b.open - a.open);

  const anonymousExamples: IssueAnonymousExample[] = examplesResult.rows.map((row) => ({
    category: row.category,
    title: row.title,
    excerpt: makeExcerpt(row.details),
    status: row.status,
  }));

  const weeklyTrend: IssueWeeklyBucket[] = trendResult.rows.map((row) => ({
    weekStart: row.week_start,
    total: row.total,
    resolved: row.resolved,
  }));

  const possibleImprovements: IssueImprovementSignal[] = improvementsResult.rows.map((row) => ({
    category: row.category,
    title: row.title,
    status: row.status,
    note: row.note.trim(),
  }));

  const responseHours = responseResult.rows[0]?.avg_response_hours;
  const avgResponseHours = responseHours == null ? null : Number(responseHours);
  const feedCategoryBreakdown = feedCategoryResult.rows.map((row) => ({
    category: row.category,
    label: postCategoryToTopic(row.category),
    count: row.count,
  }));

  return {
    period,
    audience: period === "week" ? "Quality Committee" : "Administrative Bureau",
    generatedAt: new Date().toISOString(),
    totals: { total, resolved, open, resolutionRate },
    avgResponseHours,
    feedCategoryBreakdown,
    byCategory,
    frequentProblems,
    anonymousExamples,
    emergingConcerns,
    weeklyTrend,
    possibleImprovements,
  };
}
