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

export async function buildCampusIssueReport(
  period: "week" | "month",
  sensitiveAccess: boolean,
): Promise<CampusIssueReport> {
  const db = getDatabase();

  const [categoryResult, examplesResult, trendResult, improvementsResult, responseResult, feedCategoryResult] = await Promise.all([
    db.query<CategoryAggregateRow>(
      `WITH bounds AS (
        SELECT
          date_trunc($1, now()) AS current_start,
          date_trunc($1, now()) - CASE WHEN $1 = 'week' THEN interval '1 week' ELSE interval '1 month' END AS previous_start
      ),
      effective AS (
        SELECT
          current_start,
          previous_start,
          LEAST(current_start, previous_start + (now() - current_start)) AS previous_end
        FROM bounds
      )
      SELECT
        i.category,
        count(*) FILTER (WHERE i.created_at >= e.current_start)::int AS total,
        count(*) FILTER (WHERE i.created_at >= e.current_start AND i.status = 'resolved')::int AS resolved,
        count(*) FILTER (WHERE i.created_at >= e.current_start AND i.status IN ('submitted', 'in_review'))::int AS open,
        count(*) FILTER (
          WHERE i.created_at >= e.previous_start
            AND i.created_at < e.previous_end
        )::int AS previous_total
      FROM spill_campus_issue i
      CROSS JOIN effective e
      WHERE ($2 OR NOT i.sensitive)
        AND i.created_at >= e.previous_start
      GROUP BY i.category`,
      [period, sensitiveAccess],
    ),
    db.query<ExampleRow>(
      `SELECT category, title, details, status
      FROM spill_campus_issue
      WHERE created_at >= date_trunc($1, now())
        AND NOT sensitive
      ORDER BY created_at DESC, id DESC
      LIMIT 5`,
      [period],
    ),
    db.query<WeeklyTrendRow>(
      `WITH weeks AS (
        SELECT generate_series(
          date_trunc('week', now()) - interval '3 weeks',
          date_trunc('week', now()),
          interval '1 week'
        ) AS week_start
      )
      SELECT
        to_char(w.week_start, 'YYYY-MM-DD') AS week_start,
        count(i.id)::int AS total,
        count(i.id) FILTER (WHERE i.status = 'resolved')::int AS resolved
      FROM weeks w
      LEFT JOIN spill_campus_issue i
        ON i.created_at >= w.week_start
        AND i.created_at < w.week_start + interval '1 week'
        AND ($1 OR NOT i.sensitive)
      GROUP BY w.week_start
      ORDER BY w.week_start ASC`,
      [sensitiveAccess],
    ),
    db.query<ImprovementRow>(
      `SELECT i.category, i.title, i.status, latest.note
      FROM spill_campus_issue i
      CROSS JOIN LATERAL (
        SELECT u.note
        FROM spill_campus_issue_update u
        WHERE u.issue_id = i.id
        ORDER BY u.id DESC
        LIMIT 1
      ) latest
      WHERE i.updated_at >= date_trunc($1, now())
        AND NOT i.sensitive
        AND btrim(latest.note) <> ''
      ORDER BY i.updated_at DESC, i.id DESC
      LIMIT 5`,
      [period],
    ),
    db.query<ResponseRow>(
      `SELECT
        round(
          avg(extract(epoch FROM (first_update.first_at - i.created_at)) / 3600.0)::numeric,
          1
        )::float8 AS avg_response_hours
      FROM spill_campus_issue i
      CROSS JOIN LATERAL (
        SELECT min(u.created_at) AS first_at
        FROM spill_campus_issue_update u
        WHERE u.issue_id = i.id
      ) first_update
      WHERE i.created_at >= date_trunc($1, now())
        AND ($2 OR NOT i.sensitive)
        AND first_update.first_at IS NOT NULL`,
      [period, sensitiveAccess],
    ),
    db.query<FeedCategoryRow>(
      `SELECT category, count(*)::int AS count
      FROM spill_post
      WHERE deleted_at IS NULL
        AND created_at >= date_trunc($1, now())
      GROUP BY category
      ORDER BY count DESC, category ASC`,
      [period],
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

  const avgResponseHours = responseResult.rows[0]?.avg_response_hours ?? null;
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
