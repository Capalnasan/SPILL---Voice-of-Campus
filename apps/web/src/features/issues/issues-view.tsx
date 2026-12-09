"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeading } from "@/components/ui/page-heading";
import { issueCategories, issueStatuses, type CampusIssue, type IssueSummary } from "@/lib/campus-issues";
import { useSpill } from "@/providers/spill-provider";
import styles from "./issues-view.module.css";

type IssuePage = { items: CampusIssue[]; nextCursor: string | null };

async function requestIssues<T>(query: URLSearchParams, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`/api/issues?${query}`, { signal });
  if (!response.ok) throw new Error("Campus issues could not be loaded.");
  return response.json();
}

export function IssuesView({ desk }: { desk: boolean }) {
  const { viewer } = useSpill();
  const available = Boolean(viewer);
  const review = Boolean(desk && viewer?.moderator);
  const [page, setPage] = useState<IssuePage>();
  const [period, setPeriod] = useState<"week" | "month">("week");
  const [summary, setSummary] = useState<IssueSummary[]>();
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
    void requestIssues<IssueSummary[]>(new URLSearchParams({ summary: period }), request.signal).then((result) => {
      if (!request.signal.aborted) setSummary(result);
    }).catch((failure) => { if (!request.signal.aborted) setError(failure.message); });
    return () => request.abort();
  }, [period, review, revision]);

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
      const response = await fetch("/api/issues", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
      if (!response.ok) {
        const result = await response.json();
        throw new Error(result.error?.message ?? "This change could not be saved.");
      }
      form.reset();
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

          {!review ? <form className={styles.panel} onSubmit={submit}>
            <h2>Submit an issue</h2>
            <p>Your submission is visible to you and verified reviewers. It won’t appear in the feed.</p>
            <label>Category<select name="category" required defaultValue=""><option value="" disabled>Choose a category</option>
              {issueCategories.map((category) => <option key={category}>{category}</option>)}
            </select></label>
            <label>Title<input name="title" maxLength={120} required /></label>
            <label>Details<textarea name="details" maxLength={2000} rows={4} required /></label>
            <label className={styles.check}><input name="sensitive" type="checkbox" /> Mark as sensitive</label>
            <button type="submit" disabled={busy}>Submit issue</button>
          </form> : <section className={styles.panel} aria-labelledby="summary-title">
            <h2 id="summary-title">Issue summary</h2>
            <label>Time period<select value={period} onChange={(event) => { setSummary(undefined); setPeriod(event.target.value === "week" ? "week" : "month"); }}>
              <option value="week">This week</option><option value="month">This month</option>
            </select></label>
            {summary ? <table><thead><tr><th>Category</th><th>Submitted</th><th>Resolved</th></tr></thead>
              <tbody>{issueCategories.map((category) => {
                const counts = summary.find((item) => item.category === category);
                return <tr key={category}><th scope="row">{category}</th><td>{counts?.total ?? 0}</td><td>{counts?.resolved ?? 0}</td></tr>;
              })}</tbody></table> : <p role="status">Loading summary…</p>}
          </section>}

          <section aria-labelledby="issue-list-title" className={styles.panel}>
            <h2 id="issue-list-title">{review ? "Submissions" : "Your submissions"}</h2>
            {!page && !error ? <p role="status">Loading issues…</p> : null}
            {page?.items.length === 0 ? <p>No submissions yet.</p> : null}
            {page?.items.map((item) => <article key={item.id} className={styles.issue}>
              <h3>{item.title}</h3>
              <p>{item.category} · {issueStatuses[item.status]}{item.sensitive ? " · Sensitive" : ""}</p>
              <p className={styles.details}>{item.details}</p>
              {item.latest_note ? <p><strong>Reviewer update</strong> {item.latest_note}</p> : null}
              {review ? <button type="button" onClick={() => setSelectedId(item.id)}>Update status</button> : null}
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
        </div>
      )}
    </div>
  );
}
