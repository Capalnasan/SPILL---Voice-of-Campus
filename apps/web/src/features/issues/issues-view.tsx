"use client";

import { appPath } from "@/lib/app-path";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeading } from "@/components/ui/page-heading";
import {
  formatCampusIssueReportMarkdown,
  issueCategories,
  issueStatuses,
  type CampusIssue,
  type CampusIssueReport,
} from "@/lib/campus-issues";
import { postCategoryToTopic } from "@/lib/post-topics";
import { useSpill } from "@/providers/spill-provider";
import styles from "./issues-view.module.css";

type IssuePage = { items: CampusIssue[]; nextCursor: string | null };

function formatDelta(delta: number) {
  return delta > 0 ? `+${delta}` : `${delta}`;
}

async function requestIssues<T>(query: URLSearchParams, signal?: AbortSignal): Promise<T> {
  const response = await fetch(appPath(`/api/issues?${query}`), { signal });
  if (!response.ok) throw new Error("Campus issues could not be loaded.");
  return response.json();
}

function ReportPanelBody({
  report,
  period,
}: {
  report: CampusIssueReport;
  period: "week" | "month";
}) {
  return (
    <>
      <div className={styles.metrics}>
        <div className={styles.metric}>
          <span className={styles.metricLabel}>Submitted</span>
          <span className={styles.metricValue}>{report.totals.total}</span>
        </div>
        <div className={styles.metric}>
          <span className={styles.metricLabel}>Resolved</span>
          <span className={styles.metricValue}>{report.totals.resolved}</span>
        </div>
        <div className={styles.metric}>
          <span className={styles.metricLabel}>Resolution rate</span>
          <span className={styles.metricValue}>{report.totals.resolutionRate}%</span>
        </div>
        <div className={styles.metric}>
          <span className={styles.metricLabel}>Avg. first response</span>
          <span className={styles.metricValue}>
            {report.avgResponseHours !== null && report.avgResponseHours !== undefined
              ? `${report.avgResponseHours}h`
              : "—"}
          </span>
        </div>
      </div>

      <table>
        <thead>
          <tr>
            <th>Category</th>
            <th>Submitted</th>
            <th>Resolved</th>
            <th>vs. previous</th>
          </tr>
        </thead>
        <tbody>
          {report.byCategory.map((row) => (
            <tr key={row.category}>
              <th scope="row">{row.category}</th>
              <td>{row.total}</td>
              <td>{row.resolved}</td>
              <td>{formatDelta(row.delta)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {period === "week" ? (
        <div className={styles.reportGrid}>
          <div className={styles.reportBlock}>
            <h3>Most frequent problems</h3>
            {report.frequentProblems.length ? (
              <ul className={styles.reportList}>
                {report.frequentProblems.map((row) => (
                  <li key={row.category}>
                    <strong>{row.category}</strong>
                    <span className={styles.reportMeta}>
                      {row.total} submitted · {row.open} open · {row.resolved} resolved
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p>No issues submitted this week.</p>
            )}
          </div>
          <div className={styles.reportBlock}>
            <h3>Emerging concerns</h3>
            {report.emergingConcerns.length ? (
              <ul className={styles.reportList}>
                {report.emergingConcerns.map((row) => (
                  <li key={row.category}>
                    <strong>{row.category}</strong>
                    <span className={styles.reportMeta}>
                      {formatDelta(row.delta)} vs. previous · {row.open} open
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p>No emerging concerns flagged this week.</p>
            )}
          </div>
          <div className={styles.reportBlock}>
            <h3>Anonymous examples</h3>
            {report.anonymousExamples.length ? (
              <ul className={styles.reportList}>
                {report.anonymousExamples.map((example, index) => (
                  <li key={`${example.category}-${index}`}>
                    <strong>{example.title}</strong>
                    <span className={styles.reportMeta}>
                      {example.category} · {issueStatuses[example.status]}
                    </span>
                    <span>{example.excerpt}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p>No non-sensitive examples available this week.</p>
            )}
          </div>
        </div>
      ) : (
        <div className={styles.reportGrid}>
          <div className={styles.reportBlock}>
            <h3>Weekly trend</h3>
            <table>
              <thead>
                <tr>
                  <th>Week starting</th>
                  <th>Submitted</th>
                  <th>Resolved</th>
                </tr>
              </thead>
              <tbody>
                {report.weeklyTrend.map((bucket) => (
                  <tr key={bucket.weekStart}>
                    <th scope="row">{bucket.weekStart}</th>
                    <td>{bucket.total}</td>
                    <td>{bucket.resolved}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className={styles.reportBlock}>
            <h3>Major recurring issues</h3>
            {report.frequentProblems.length ? (
              <ul className={styles.reportList}>
                {report.frequentProblems.map((row) => (
                  <li key={row.category}>
                    <strong>{row.category}</strong>
                    <span className={styles.reportMeta}>
                      {row.total} submitted · {row.open} open · {row.resolved} resolved
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p>No recurring issues this month.</p>
            )}
          </div>
          <div className={styles.reportBlock}>
            <h3>Possible improvements</h3>
            {report.possibleImprovements.length ? (
              <ul className={styles.reportList}>
                {report.possibleImprovements.map((item, index) => (
                  <li key={`${item.category}-${index}`}>
                    <strong>{item.title}</strong>
                    <span className={styles.reportMeta}>
                      {item.category} · {issueStatuses[item.status]}
                    </span>
                    <span>{item.note}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p>No reviewer improvement notes this month.</p>
            )}
          </div>
        </div>
      )}

      {report.feedCategoryBreakdown?.length ? (
        <div className={styles.reportBlock}>
          <h3>Public feed topics</h3>
          <ul className={styles.reportList}>
            {report.feedCategoryBreakdown.map((topic) => (
              <li key={topic.category}>
                <strong>{topic.label || postCategoryToTopic(topic.category)}</strong>
                <span className={styles.reportMeta}>
                  {topic.count} {topic.count === 1 ? "spill" : "spills"}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </>
  );
}

export function IssuesView({
  desk,
  initialCategory,
  initialSensitive,
}: {
  desk: boolean;
  initialCategory?: CampusIssue["category"];
  initialSensitive?: boolean;
}) {
  const { viewer } = useSpill();
  const available = Boolean(viewer);
  const review = Boolean(desk && viewer?.moderator);
  const [page, setPage] = useState<IssuePage>();
  const [period, setPeriod] = useState<"week" | "month">("week");
  const [report, setReport] = useState<CampusIssueReport>();
  const [communityPeriod, setCommunityPeriod] = useState<"week" | "month">("week");
  const [communityReport, setCommunityReport] = useState<CampusIssueReport>();
  const [communityReportUnavailable, setCommunityReportUnavailable] = useState(false);
  const [selectedId, setSelectedId] = useState("");
  const selected = page?.items.find((item) => item.id === selectedId);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (!available) return;
    const request = new AbortController();
    const query = new URLSearchParams(review ? { desk: "1" } : {});
    void requestIssues<IssuePage>(query, request.signal).then((result) => {
      if (!request.signal.aborted) setPage(result);
    }).catch((failure) => { if (!request.signal.aborted) setError(failure.message); });
    return () => request.abort();
  }, [available, review, revision]);

  useEffect(() => {
    if (!review) return;
    const request = new AbortController();
    void requestIssues<CampusIssueReport>(new URLSearchParams({ report: period }), request.signal).then((result) => {
      if (!request.signal.aborted) setReport(result);
    }).catch((failure) => { if (!request.signal.aborted) setError(failure.message); });
    return () => request.abort();
  }, [period, review, revision]);

  useEffect(() => {
    if (!available || review) return;
    const request = new AbortController();
    void requestIssues<CampusIssueReport>(
      new URLSearchParams({ communityReport: communityPeriod }),
      request.signal,
    ).then((result) => {
      if (!request.signal.aborted) {
        setCommunityReport(result);
        setCommunityReportUnavailable(false);
      }
    }).catch(() => {
      if (!request.signal.aborted) setCommunityReportUnavailable(true);
    });
    return () => request.abort();
  }, [available, communityPeriod, review, revision]);

  async function copyMarkdown(targetReport: CampusIssueReport | undefined) {
    if (!targetReport) return;
    setError("");
    try {
      await navigator.clipboard.writeText(formatCampusIssueReportMarkdown(targetReport));
      setNotice("Report copied as Markdown.");
    } catch {
      setError("Could not copy report.");
    }
  }

  function downloadMarkdown(targetReport: CampusIssueReport | undefined, targetPeriod: "week" | "month") {
    if (!targetReport) return;
    setError("");
    const blob = new Blob([formatCampusIssueReportMarkdown(targetReport)], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `spill-${targetPeriod}-report.md`;
    document.body.append(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    setNotice(`Downloaded spill-${targetPeriod}-report.md.`);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = Object.fromEntries(new FormData(form));
    const data = review && selected ? { ...fields, action: "review", id: selected.id, expected: selected.status }
      : { ...fields, action: "submit", sensitive: fields.sensitive === "on" };
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(appPath("/api/issues"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
      if (!response.ok) {
        const result = await response.json();
        throw new Error(result.error?.message ?? "This change could not be saved.");
      }
      form.reset();
      if (review) setSelectedId("");
      setRevision((value) => value + 1);
      setNotice(review ? "Issue updated." : "Campus issue submitted for private review.");
    } catch (failure) { setError(failure instanceof Error ? failure.message : "This change could not be saved."); }
    finally { setBusy(false); }
  }

  async function loadMore() {
    if (!page?.nextCursor || busy) return;
    setBusy(true);
    try {
      const query = new URLSearchParams({ before: page.nextCursor });
      if (review) query.set("desk", "1");
      const more = await requestIssues<IssuePage>(query);
      setPage({ items: [...page.items, ...more.items], nextCursor: more.nextCursor });
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Couldn’t load more issues."); }
    finally { setBusy(false); }
  }

  return (
    <div>
      <PageHeading title={review ? "Review campus issues" : "Campus issues"}
        description={review ? "Review private submissions and share status updates with reporters." : "Send campus feedback privately and track what happens next."} />
      {viewer?.moderator ? <div className={styles.navigation}>
        <Link href={review ? "/issues" : "/issues?desk=1"}>{review ? "My submissions" : "Issue review desk"}</Link>
        {review ? <Link href="/admin">Moderation desk</Link> : null}
      </div> : null}
      {!available ? <EmptyState title="Campus issues are available in shared mode." description="Open the local app with PostgreSQL to use private submissions." /> : (
        <div className={styles.content}>
          {error ? <p role="alert">{error}</p> : null}
          {notice ? <p role="status">{notice}</p> : null}

          {!review ? <form className={styles.panel} key={`${initialCategory ?? ""}-${initialSensitive ? "1" : "0"}`} onSubmit={submit}>
            <h2>Submit an issue</h2>
            <p>Your submission is visible to you and verified reviewers. It won’t appear in the feed.</p>
            <label>Category<select name="category" required defaultValue={initialCategory ?? ""}><option value="" disabled>Choose a category</option>
              {issueCategories.map((category) => <option key={category}>{category}</option>)}
            </select></label>
            <label>Title<input name="title" maxLength={120} required /></label>
            <label>Details<textarea name="details" maxLength={2000} rows={4} required /></label>
            <label className={styles.check}><input name="sensitive" type="checkbox" defaultChecked={Boolean(initialSensitive)} /> Mark as sensitive</label>
            <button type="submit" disabled={busy}>Submit issue</button>
          </form> : <section className={styles.panel} aria-labelledby="summary-title">
            <div className={styles.reportHeader}>
              <div>
                <h2 id="summary-title">Issue report</h2>
                <p className={styles.reportSubtitle}>
                  {period === "week" ? "Weekly report · Quality Committee" : "Monthly report · Administrative Bureau"}
                </p>
              </div>
              <div className={styles.reportActions}>
                <button type="button" onClick={() => copyMarkdown(report)} disabled={!report}>Copy Markdown</button>
                <button type="button" onClick={() => downloadMarkdown(report, period)} disabled={!report}>Download .md</button>
              </div>
            </div>
            <label>Time period<select value={period} onChange={(event) => { setReport(undefined); setPeriod(event.target.value === "week" ? "week" : "month"); }}>
              <option value="week">This week</option><option value="month">This month</option>
            </select></label>
            {report ? <ReportPanelBody report={report} period={period} /> : <p role="status">Loading report…</p>}
          </section>}

          <section aria-labelledby="issue-list-title" className={styles.panel}>
            <h2 id="issue-list-title">{review ? "Submissions" : "Your submissions"}</h2>
            {!page && !error ? <p role="status">Loading issues…</p> : null}
            {page?.items.length === 0 ? <p>No submissions yet.</p> : null}
            {page?.items.map((item) => <article key={item.id} className={styles.issue}>
              <h3>{item.title}</h3>
              <p>{item.category} · {issueStatuses[item.status]}{item.sensitive ? " · Sensitive" : ""}</p>
              <p className={styles.details}>{item.details}</p>
              {item.updates?.length ? (
                <ol className={styles.timeline} aria-label="Status updates">
                  {item.updates.map((update, index) => (
                    <li key={`${item.id}-update-${index}`}>
                      <div className={styles.timelineMeta}>
                        <strong>{issueStatuses[update.status]}</strong>
                        <time dateTime={update.created_at}>{new Date(update.created_at).toLocaleString()}</time>
                      </div>
                      {update.note ? <p>{update.note}</p> : null}
                    </li>
                  ))}
                </ol>
              ) : item.latest_note ? <p><strong>Reviewer update</strong> {item.latest_note}</p> : null}
              {review ? (
                <button
                  type="button"
                  aria-expanded={selected?.id === item.id}
                  onClick={() => setSelectedId(selected?.id === item.id ? "" : item.id)}
                >
                  Update status
                </button>
              ) : null}
              {review && selected?.id === item.id ? <form className={styles.update} key={`${item.id}-${item.status}`} onSubmit={submit}>
                <label>Status<select name="status" defaultValue="" required><option value="" disabled>Choose a status</option>
                  {(["in_review", "resolved", "closed"] as const).filter((value) => value !== item.status)
                    .map((value) => <option value={value} key={value}>{issueStatuses[value]}</option>)}
                </select></label>
                <label>Update for the reporter<textarea name="note" rows={2} maxLength={500} /></label>
                <button type="submit" disabled={busy}>Save update</button>
              </form> : null}
            </article>)}
            {page?.nextCursor ? <button type="button" onClick={loadMore} disabled={busy}>Load more issues</button> : null}
          </section>

          {!review ? (
            <section aria-labelledby="community-report-title" className={styles.panel}>
              <div className={styles.reportHeader}>
                <div>
                  <h2 id="community-report-title">Published campus report</h2>
                  <p className={styles.reportSubtitle}>
                    {communityPeriod === "week"
                      ? "Weekly summary · Anonymized university-wide trends"
                      : "Monthly summary · Anonymized university-wide trends"}
                  </p>
                </div>
                <div className={styles.reportActions}>
                  <button type="button" onClick={() => copyMarkdown(communityReport)} disabled={!communityReport}>Copy Markdown</button>
                  <button type="button" onClick={() => downloadMarkdown(communityReport, communityPeriod)} disabled={!communityReport}>Download .md</button>
                </div>
              </div>
              <label>
                Report period
                <select
                  value={communityPeriod}
                  onChange={(event) => {
                    setCommunityReport(undefined);
                    setCommunityReportUnavailable(false);
                    setCommunityPeriod(event.target.value === "week" ? "week" : "month");
                  }}
                >
                  <option value="week">This week</option>
                  <option value="month">This month</option>
                </select>
              </label>
              {communityReport ? (
                <ReportPanelBody report={communityReport} period={communityPeriod} />
              ) : communityReportUnavailable ? (
                <p>The published campus summary is temporarily unavailable.</p>
              ) : (
                <p>Loading published report…</p>
              )}
            </section>
          ) : null}
        </div>
      )}
    </div>
  );
}
