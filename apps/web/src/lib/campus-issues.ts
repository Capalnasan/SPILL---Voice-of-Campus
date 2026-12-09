export const issueCategories = [
  "Teaching quality", "Exams and grading", "Administration", "Infrastructure", "Safety", "Communication",
] as const;

export const issueStatuses = {
  submitted: "Submitted",
  in_review: "In review",
  resolved: "Resolved",
  closed: "Closed",
} as const;

export type CampusIssueUpdate = {
  status: "in_review" | "resolved" | "closed";
  note: string;
  created_at: string;
};

export type CampusIssue = {
  id: string;
  title: string;
  details: string;
  category: (typeof issueCategories)[number];
  status: keyof typeof issueStatuses;
  sensitive: boolean;
  updated_at: string;
  latest_note: string | null;
  updates?: CampusIssueUpdate[];
};

export type IssueSummary = { category: CampusIssue["category"]; total: number; resolved: number };

export type IssueReportCategoryRow = {
  category: CampusIssue["category"];
  total: number;
  resolved: number;
  open: number;
  previousTotal: number;
  delta: number;
};

export type IssueAnonymousExample = {
  category: CampusIssue["category"];
  title: string;
  excerpt: string;
  status: CampusIssue["status"];
};

export type IssueWeeklyBucket = {
  weekStart: string;
  total: number;
  resolved: number;
};

export type IssueImprovementSignal = {
  category: CampusIssue["category"];
  title: string;
  status: CampusIssue["status"];
  note: string;
};

export type CampusIssueReport = {
  period: "week" | "month";
  audience: "Quality Committee" | "Administrative Bureau";
  generatedAt: string;
  totals: { total: number; resolved: number; open: number; resolutionRate: number };
  avgResponseHours?: number | null;
  feedCategoryBreakdown?: Array<{ category: string; label: string; count: number }>;
  byCategory: IssueReportCategoryRow[];
  frequentProblems: IssueReportCategoryRow[];
  anonymousExamples: IssueAnonymousExample[];
  emergingConcerns: IssueReportCategoryRow[];
  weeklyTrend: IssueWeeklyBucket[];
  possibleImprovements: IssueImprovementSignal[];
};

export function isIssueCategory(value: unknown): value is CampusIssue["category"] {
  return typeof value === "string" && (issueCategories as readonly string[]).includes(value);
}

function formatDelta(delta: number): string {
  return delta > 0 ? `+${delta}` : `${delta}`;
}

function cleanText(value: string): string {
  return value
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\\/g, "\\\\")
    .replace(/([`*_~[\]|])/g, "\\$1")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function formatCampusIssueReportMarkdown(report: CampusIssueReport): string {
  const heading = report.period === "week" ? "Weekly Campus Issue Report" : "Monthly Campus Issue Report";
  const lines: string[] = [
    `# Spill ${heading}`,
    "",
    `- **Audience:** ${report.audience}`,
    `- **Generated:** ${report.generatedAt}`,
    "",
    "## Summary Totals",
    "",
    `- **Submitted:** ${report.totals.total}`,
    `- **Resolved:** ${report.totals.resolved} (${report.totals.resolutionRate}%)`,
    `- **Open:** ${report.totals.open}`,
    ...(typeof report.avgResponseHours === "number"
      ? [`- **Average first response:** ${report.avgResponseHours} hours`]
      : []),
    "",
  ];

  if (report.period === "week") {
    lines.push(
      "## Issues by Category",
      "",
      "| Category | Submitted | Resolved | Open | vs. Previous |",
      "| --- | ---: | ---: | ---: | ---: |",
      ...report.byCategory.map(
        (row) => `| ${row.category} | ${row.total} | ${row.resolved} | ${row.open} | ${formatDelta(row.delta)} |`,
      ),
      "",
      "## Most Frequent Problems",
      "",
      ...(report.frequentProblems.length
        ? report.frequentProblems.map(
          (row) => `- **${row.category}**: ${row.total} submitted (${row.open} open, ${row.resolved} resolved)`,
        )
        : ["- No issues submitted in this period."]),
      "",
      "## Anonymous Examples",
      "",
      ...(report.anonymousExamples.length
        ? report.anonymousExamples.map(
          (example) =>
            `- **[${example.category} · ${issueStatuses[example.status]}]** ${cleanText(example.title)} — ${cleanText(example.excerpt)}`,
        )
        : ["- No non-sensitive examples available for this period."]),
      "",
      "## Emerging Concerns",
      "",
      ...(report.emergingConcerns.length
        ? report.emergingConcerns.map(
          (row) =>
            `- **${row.category}**: ${formatDelta(row.delta)} vs. previous period (${row.open} open, ${row.total} total)`,
        )
        : ["- No emerging concerns flagged for this period."]),
    );
  } else {
    lines.push(
      "## Category Trends vs. Previous Period",
      "",
      "| Category | Submitted | Resolved | Open | Previous | Change |",
      "| --- | ---: | ---: | ---: | ---: | ---: |",
      ...report.byCategory.map(
        (row) =>
          `| ${row.category} | ${row.total} | ${row.resolved} | ${row.open} | ${row.previousTotal} | ${formatDelta(row.delta)} |`,
      ),
      "",
      "## 4-Week Trend",
      "",
      ...(report.weeklyTrend.length
        ? [
          "| Week Starting | Submitted | Resolved |",
          "| --- | ---: | ---: |",
          ...report.weeklyTrend.map((bucket) => `| ${bucket.weekStart} | ${bucket.total} | ${bucket.resolved} |`),
        ]
        : ["- No weekly trend data available."]),
      "",
      "## Major Recurring Issues",
      "",
      ...(report.frequentProblems.length
        ? report.frequentProblems.map(
          (row) => `- **${row.category}**: ${row.total} submitted (${row.open} open, ${row.resolved} resolved)`,
        )
        : ["- No major recurring issues in this period."]),
      "",
      "## Possible Improvements",
      "",
      ...(report.possibleImprovements.length
        ? report.possibleImprovements.map(
          (item) =>
            `- **[${item.category} · ${issueStatuses[item.status]}]** ${cleanText(item.title)}: ${cleanText(item.note)}`,
        )
        : ["- No reviewer improvement notes recorded in this period."]),
    );
  }

  if (report.feedCategoryBreakdown?.length) {
    lines.push(
      "",
      "## Public Feed Topics",
      "",
      "| Topic | Spills |",
      "| --- | ---: |",
      ...report.feedCategoryBreakdown.map((item) => `| ${cleanText(item.label)} | ${item.count} |`),
    );
  }

  return `${lines.join("\n")}\n`;
}
