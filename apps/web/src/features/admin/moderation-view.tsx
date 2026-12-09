"use client";

import { useDeferredValue, useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Check,
  ChevronRight,
  EyeOff,
  Flag,
  Gauge,
  MessageSquareText,
  Search,
  ShieldCheck,
  UserRound,
  X,
} from "lucide-react";
import { localReportsRepository, type LocalReport, type ReportStatus } from "@/repositories/local-reports-repository";
import { changeCommunity } from "@/lib/community-client";
import styles from "./moderation-view.module.css";

type Report = {
  id: string;
  reason: string;
  content: string;
  author: string;
  reportedBy: string;
  age: string;
  severity: "high" | "medium" | "low";
  context: string;
  status: ReportStatus;
  target?: "spill" | "reply" | "account";
  restorable?: boolean;
  history?: { action: string; date: string }[];
};

type Decision = "remove" | "dismiss" | "suspend" | "restore";
type Queue = { items: Report[]; nextCursor: string | null };

async function fetchQueue(tab: "open" | "reviewed", query: string, before?: string, signal?: AbortSignal): Promise<Queue> {
  const params = new URLSearchParams({ moderation: "1", status: tab, q: query });
  if (before) params.set("before", before);
  const response = await fetch(`/api/community?${params}`, { signal });
  if (!response.ok) throw new Error("The moderation queue could not be loaded.");
  return response.json();
}

const seedReports: Report[] = [
  {
    id: "SP-1048",
    reason: "Targeted harassment",
    content: "everyone knows who this is about. maybe they should finally take the hint and leave.",
    author: "Anonymous",
    reportedBy: "3 community members",
    age: "6 min ago",
    severity: "high",
    context: "The post references a recent campus event and may identify a private person through context.",
    status: "open",
  },
  {
    id: "SP-1047",
    reason: "Personal information",
    content: "does anybody else in the east dorm know what happened on the third floor last night?",
    author: "hallwayecho",
    reportedBy: "1 community member",
    age: "18 min ago",
    severity: "medium",
    context: "Potentially sensitive location detail. No direct name or contact information appears in the post.",
    status: "open",
  },
  {
    id: "SP-1046",
    reason: "Spam",
    content: "selling two tickets for friday — message me if you want them.",
    author: "weekendplans",
    reportedBy: "Automated signal",
    age: "41 min ago",
    severity: "low",
    context: "The author has not posted duplicate content. This may be a legitimate community exchange.",
    status: "open",
  },
];

const navItems = [
  { label: "Overview", icon: Gauge },
  { label: "Reports", icon: Flag, active: true },
  { label: "Users", icon: UserRound },
  { label: "Keywords", icon: MessageSquareText },
];

export function ModerationView({ live = false }: { live?: boolean }) {
  const [reports, setReports] = useState(() => live ? [] : seedReports);
  const [localReports, setLocalReports] = useState<LocalReport[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [pending, setPending] = useState(false);
  const [tab, setTab] = useState<"open" | "reviewed">("open");
  const [cursor, setCursor] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const search = useDeferredValue(query.trim());
  useEffect(() => {
    if (live) {
      const controller = new AbortController();
      void fetchQueue(tab, search, undefined, controller.signal).then(({ items, nextCursor }) => {
        if (controller.signal.aborted) return;
        setReports(items);
        setCursor(nextCursor);
      }).catch(() => {
        if (!controller.signal.aborted) setStatus("The moderation queue could not be loaded.");
      });
      return () => controller.abort();
    }
    function refresh() { setLocalReports(localReportsRepository.load()); }
    const frame = window.requestAnimationFrame(refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("storage", refresh);
    };
  }, [live, revision, search, tab]);

  useEffect(() => {
    if (!status) return;
    const timeout = window.setTimeout(() => setStatus(""), 2400);
    return () => window.clearTimeout(timeout);
  }, [status]);

  const queue = [...localReports.map((report) => ({
    ...report,
    reportedBy: "Preview user",
    age: "Saved locally",
    severity: "medium" as const,
    context: "This report was saved on this device for preview.",
  })), ...reports];
  const visibleReports: Report[] = live ? reports.filter((report) => (report.status === "open") === (tab === "open")) : queue.filter(
    (report) =>
      report.status === "open" &&
      `${report.id} ${report.reason} ${report.content}`.toLowerCase().includes(query.toLowerCase()),
  );
  const selected = visibleReports.find((report) => report.id === selectedId) ?? visibleReports[0];
  const isLocalReport = selected?.id.startsWith("local-");

  async function loadMore() {
    if (!cursor || pending) return;
    setPending(true);
    try {
      const { items, nextCursor } = await fetchQueue(tab, search, cursor);
      setReports((current) => [...current, ...items]);
      setCursor(nextCursor);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Couldn’t load more reports.");
    } finally { setPending(false); }
  }

  async function review(decision: Decision) {
    if (!selected) return;
    const reviewedId = selected.id;
    const nextStatus: Exclude<ReportStatus, "open"> = decision === "dismiss" ? "dismissed" : "resolved";
    if (live) {
      setPending(true);
      try {
        await changeCommunity({ action: "reviewReport", reportId: reviewedId, decision });
        if (decision !== "restore") setReports((items) => items.filter((report) => report.id !== reviewedId));
        setRevision((value) => value + 1);
      } catch (error) {
        setStatus(error instanceof Error ? error.message : "The review could not be saved.");
        return;
      } finally {
        setPending(false);
      }
    } else if (isLocalReport) {
      if (!localReportsRepository.review(reviewedId, nextStatus)) {
        setStatus("The review could not be saved on this device.");
        return;
      }
      setLocalReports(localReportsRepository.load());
    } else {
      setReports((items) => items.map((report) => report.id === reviewedId ? { ...report, status: nextStatus } : report));
    }
    setSelectedId("");
    setStatus(decision === "restore" ? "The report target was restored." : nextStatus === "resolved" ? `${reviewedId} actioned` : `${reviewedId} dismissed`);
  }

  return (
    <div className={styles.adminShell}>
      <aside className={styles.sidebar}>
        <Link href="/feed" className={styles.brand}>
          <span className="display-type">spill</span><i aria-hidden="true" />
        </Link>
        <p className={styles.deskLabel}>Moderation desk</p>
        <nav aria-label="Moderation navigation">
          {navItems.filter((item) => !live || item.active).map(({ label, icon: Icon, active }) => (
            <button type="button" key={label} className={active && (!live || tab === "open") ? styles.navActive : ""} onClick={live ? () => setTab("open") : undefined}>
              <Icon size={18} aria-hidden="true" /> {label}
              {label === "Reports" ? <span>{visibleReports.length}</span> : null}
            </button>
          ))}
          {live ? <button type="button" disabled={pending} className={tab === "reviewed" ? styles.navActive : ""} onClick={() => setTab("reviewed")}>
            <Check size={18} aria-hidden="true" /> Review history
          </button> : null}
          {live ? <Link className={styles.deskLink} href="/issues?desk=1"><MessageSquareText size={18} aria-hidden="true" /> Campus issues</Link> : null}
        </nav>
        <div className={styles.sidebarFooter}>
          <ShieldCheck size={19} aria-hidden="true" />
          <span><strong>Safety status</strong><small>All systems normal</small></span>
        </div>
      </aside>

      <main className={styles.main}>
        <header className={styles.topbar}>
          <div>
            <Link href="/feed" aria-label="Back to Spill"><ArrowLeft size={19} /></Link>
            <div><h1 className="display-type">Reports</h1><p>Keep the conversation human.</p></div>
          </div>
          <span className={styles.modAvatar}>M</span>
        </header>

        <section className={styles.workspace}>
          <div className={styles.queue}>
            <div className={styles.queueHeader}>
              <div><strong>{tab === "open" ? "Review queue" : "Review history"}</strong><span>{visibleReports.length} {tab}</span></div>
              <label>
                <Search size={17} aria-hidden="true" />
                <span className="sr-only">Search reports</span>
                <input value={query} disabled={pending} onChange={(event) => setQuery(event.target.value)} placeholder="Search reports" />
              </label>
            </div>

            <div className={styles.reportList}>
              {visibleReports.map((report) => (
                <button
                  type="button"
                  key={report.id}
                  className={report.id === selected?.id ? styles.reportActive : ""}
                  onClick={() => setSelectedId(report.id)}
                >
                  <span className={`${styles.severity} ${styles[report.severity]}`} />
                  <span className={styles.reportCopy}>
                    <span><strong>{report.reason}</strong><time>{report.age}</time></span>
                    <small>{report.content}</small>
                    <em>{report.id} · {report.reportedBy}</em>
                  </span>
                  <ChevronRight size={18} aria-hidden="true" />
                </button>
              ))}
              {!visibleReports.length ? (
                <div className={styles.clearQueue}>
                  <Check size={25} aria-hidden="true" />
                  <strong>{tab === "open" ? "Queue cleared." : "No reviewed reports found."}</strong>
                  <span>That’s a kinder internet for today.</span>
                </div>
              ) : null}
              {live && cursor ? <button type="button" disabled={pending} onClick={loadMore}>Load more reports</button> : null}
            </div>
          </div>

          <aside className={styles.detail} aria-live="polite">
            {selected ? (
              <>
                <div className={styles.detailTopline}>
                  <span className={`${styles.severityLabel} ${styles[selected.severity]}`}>{selected.severity} priority</span>
                  <span>{selected.id}</span>
                </div>
                <h2 className="display-type">{selected.reason}</h2>
                <p className={styles.reportMeta}>Reported by {selected.reportedBy} · {selected.age}</p>
                <blockquote>{selected.content}</blockquote>
                <dl>
                  <div><dt>{selected.target === "account" ? "Account" : "Author"}</dt><dd>{selected.author}</dd></div>
                  {!live && !isLocalReport ? <>
                    <div><dt>Previous strikes</dt><dd>{selected.severity === "high" ? "1 warning" : "None"}</dd></div>
                    <div><dt>Reach</dt><dd>{selected.severity === "high" ? "184 views" : "Under 50 views"}</dd></div>
                  </> : null}
                </dl>
                <div className={styles.context}>
                  <EyeOff size={18} aria-hidden="true" />
                  <div><strong>Context check</strong><p>{selected.context}</p></div>
                </div>
                {selected.history?.length ? <ul aria-label="Moderation decisions">
                  {selected.history.map((item, index) => <li key={`${item.date}-${index}`}>
                    {item.action} · <time dateTime={item.date}>{new Date(item.date).toLocaleString()}</time>
                  </li>)}
                </ul> : null}
                {selected.status === "open" ? <div className={styles.actions}>
                  <button type="button" disabled={pending} className={styles.resolve} onClick={() => review(selected.target === "account" ? "suspend" : "remove")}>
                    <ShieldCheck size={18} aria-hidden="true" /> {live ? selected.target === "account" ? "Suspend account" : `Remove ${selected.target ?? "spill"}` : isLocalReport ? "Resolve report" : "Remove & notify"}
                  </button>
                  <button type="button" disabled={pending} onClick={() => review("dismiss")}>
                    <X size={18} aria-hidden="true" /> Dismiss report
                  </button>
                </div> : selected.restorable ? <div className={styles.actions}>
                  <button type="button" disabled={pending} onClick={() => review("restore")}>Restore {selected.target}</button>
                </div> : null}
              </>
            ) : (
              <div className={styles.detailEmpty}><ShieldCheck size={34} /><h2 className="display-type">Nothing to review.</h2></div>
            )}
          </aside>
        </section>
      </main>
      <div className={`${styles.toast} ${status ? styles.toastVisible : ""}`} role="status">{status}</div>
    </div>
  );
}

