export const reportReasons = ["Targeted harassment", "Personal information", "Spam", "Other"] as const;

export type ReportReason = (typeof reportReasons)[number];
export type ReportStatus = "open" | "resolved" | "dismissed";

export type LocalReport = {
  id: string;
  postId: string;
  reason: ReportReason;
  content: string;
  author: string;
  status: ReportStatus;
};

const storageKey = "spill.reports.v1";

export function isReportReason(value: unknown): value is ReportReason {
  return reportReasons.some((reason) => reason === value);
}

function isLocalReport(value: unknown): value is LocalReport {
  if (!value || typeof value !== "object") return false;
  const report = value as Partial<LocalReport>;
  return typeof report.id === "string" && typeof report.postId === "string"
    && typeof report.content === "string" && typeof report.author === "string"
    && isReportReason(report.reason)
    && (report.status === "open" || report.status === "resolved" || report.status === "dismissed");
}

function readReports(): LocalReport[] {
  const value: unknown = JSON.parse(window.localStorage.getItem(storageKey) ?? "[]");
  return Array.isArray(value) ? value.filter(isLocalReport) : [];
}

function saveReports(reports: LocalReport[]) {
  window.localStorage.setItem(storageKey, JSON.stringify(reports));
}

export const localReportsRepository = {
  load() {
    try { return readReports(); } catch { return []; }
  },
  submit(report: Omit<LocalReport, "id" | "status">) {
    try {
      const reports = readReports();
      if (reports.some((item) => item.postId === report.postId && item.status === "open")) return "duplicate";
      saveReports([{ ...report, id: `local-${crypto.randomUUID()}`, status: "open" }, ...reports]);
      return "saved";
    } catch {
      return "error";
    }
  },
  review(id: string, status: Exclude<ReportStatus, "open">) {
    try {
      const reports = readReports().map((report) => report.id === id ? { ...report, status } : report);
      saveReports(reports);
      return true;
    } catch {
      return false;
    }
  },
};
