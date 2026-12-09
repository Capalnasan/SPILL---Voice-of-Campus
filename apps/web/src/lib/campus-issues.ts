export const issueCategories = [
  "Teaching quality", "Exams and grading", "Administration", "Infrastructure", "Safety", "Communication",
] as const;

export const issueStatuses = {
  submitted: "Submitted",
  in_review: "In review",
  resolved: "Resolved",
  closed: "Closed",
} as const;

export type CampusIssue = {
  id: string;
  title: string;
  details: string;
  category: (typeof issueCategories)[number];
  status: keyof typeof issueStatuses;
  sensitive: boolean;
  updated_at: string;
  latest_note: string | null;
};

export type IssueSummary = { category: CampusIssue["category"]; total: number; resolved: number };
