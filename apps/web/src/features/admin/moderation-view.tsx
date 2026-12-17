"use client";

import { appPath } from "@/lib/app-path";
import { useDeferredValue, useEffect, useState, type FormEvent } from "react";
import Image from "next/image";
import Link from "next/link";
import {
  ArrowLeft,
  Check,
  ChevronRight,
  EyeOff,
  Flag,
  KeyRound,
  MessageSquareText,
  Search,
  ShieldCheck,
  X,
} from "lucide-react";
import { localReportsRepository, type LocalReport, type ReportStatus } from "@/repositories/local-reports-repository";
import { changeCommunity } from "@/lib/community-client";
import type { RevealRequestView } from "@/server/reveal";
import styles from "./moderation-view.module.css";

type RevealAttemptView = {
  id: string;
  status: "pending" | "approved" | "rejected";
  reason: string;
  certificateRef?: string | null;
  createdAt: string;
  resolvedAt: string | null;
  audit: Array<{ event: string; actor: string; detail: string; date: string }>;
};

type RevealView = RevealRequestView & {
  certificateRef?: string | null;
  previousAttempts?: RevealAttemptView[];
};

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
  anonymousPost?: boolean;
  reveal?: RevealView | null;
  restorable?: boolean;
  history?: { action: string; date: string; moderator?: string; note?: string }[];
  postId?: string | null;
  image?: string | null;
  contentNote?: string | null;
  pollOptions?: string[] | null;
  parentPostContent?: string | null;
  targetDeleted?: boolean;
  canSuspendRevealedAuthor?: boolean;
  authorSuspended?: boolean;
  authorRestorable?: boolean;
};

type QueueTab = "open" | "reviewed" | "reveals";
type Decision = "remove" | "dismiss" | "suspend" | "restore" | "warn";
type Queue = {
  items: Report[];
  nextCursor: string | null;
  openCount?: number;
  pendingRevealCount?: number;
};

async function postReveal(payload: Record<string, unknown>): Promise<unknown> {
  const response = await fetch(appPath("/api/reveal"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(body?.error?.message ?? "The identity reveal request could not be saved.");
  }
  if (response.status === 204) return null;
  return response.json().catch(() => null);
}

async function fetchQueue(tab: QueueTab, query: string, before?: string, signal?: AbortSignal): Promise<Queue> {
  const params = new URLSearchParams({ moderation: "1", status: tab, q: query });
  if (before) params.set("before", before);
  const response = await fetch(appPath(`/api/community?${params}`), { signal });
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

export function ModerationView({
  live = false,
  canModerate = true,
  canReveal = false,
  initialTab = "open",
}: {
  live?: boolean;
  canModerate?: boolean;
  canReveal?: boolean;
  initialTab?: QueueTab;
}) {
  const [reports, setReports] = useState(() => live ? [] : seedReports);
  const [localReports, setLocalReports] = useState<LocalReport[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [pending, setPending] = useState(false);
  const [tab, setTab] = useState<QueueTab>(initialTab);
  const [cursor, setCursor] = useState<string | null>(null);
  const [liveOpenCount, setLiveOpenCount] = useState<number | null>(null);
  const [pendingRevealCount, setPendingRevealCount] = useState(0);
  const [revision, setRevision] = useState(0);
  const [revealReason, setRevealReason] = useState("");
  const [certificateRef, setCertificateRef] = useState("");
  const [decisionNote, setDecisionNote] = useState("");
  const [modNote, setModNote] = useState("");
  const [reopenRevealForm, setReopenRevealForm] = useState(false);
  const [viewedIdentities, setViewedIdentities] = useState<Record<string, { handle: string; email: string }>>({});
  const search = useDeferredValue(query.trim());
  const keyholderOnly = live && !canModerate && canReveal;

  function resetRevealInputs() {
    setRevealReason("");
    setCertificateRef("");
    setDecisionNote("");
    setModNote("");
    setReopenRevealForm(false);
    setViewedIdentities({});
  }

  function selectReport(id: string) {
    setSelectedId(id);
    resetRevealInputs();
  }

  function switchTab(nextTab: QueueTab) {
    setTab(nextTab);
    setSelectedId("");
    resetRevealInputs();
  }

  useEffect(() => {
    if (live) {
      const controller = new AbortController();
      void fetchQueue(tab, search, undefined, controller.signal).then(
        ({ items, nextCursor, openCount: serverOpenCount, pendingRevealCount: serverPendingRevealCount }) => {
          if (controller.signal.aborted) return;
          setReports(items);
          setCursor(nextCursor);
          if (typeof serverOpenCount === "number") {
            setLiveOpenCount(serverOpenCount);
          } else if (tab === "open" && !search) {
            setLiveOpenCount(items.filter((item) => item.status === "open").length);
          }
          setPendingRevealCount(typeof serverPendingRevealCount === "number" ? serverPendingRevealCount : 0);
        },
      ).catch(() => {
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

  const queue: Report[] = [...localReports.map((report) => ({
    ...report,
    reportedBy: "Preview user",
    age: "Saved locally",
    severity: "medium" as const,
    context: "This report was saved on this device for preview.",
  })), ...reports];

  const visibleReports: Report[] = (live ? reports : queue).filter((report) => {
    const matchesTab =
      tab === "reveals"
        ? live || Boolean(report.reveal)
        : (report.status === "open") === (tab === "open");
    if (!matchesTab) return false;
    if (live) return true;
    return `${report.id} ${report.reason} ${report.content}`.toLowerCase().includes(query.toLowerCase());
  });

  const openCount = live
    ? (liveOpenCount ?? (tab === "open" ? visibleReports.length : null))
    : queue.filter((report) => report.status === "open").length;

  const selected = visibleReports.find((report) => report.id === selectedId) ?? visibleReports[0];
  const isLocalReport = selected?.id.startsWith("local-");

  async function loadMore() {
    if (!cursor || pending) return;
    setPending(true);
    try {
      const { items, nextCursor, openCount: serverOpenCount, pendingRevealCount: serverPendingRevealCount } =
        await fetchQueue(tab, search, cursor);
      setReports((current) => {
        const next = [...current, ...items];
        if (typeof serverOpenCount === "number") {
          setLiveOpenCount(serverOpenCount);
        } else if (tab === "open" && !search) {
          setLiveOpenCount(next.filter((item) => item.status === "open").length);
        }
        return next;
      });
      setPendingRevealCount(typeof serverPendingRevealCount === "number" ? serverPendingRevealCount : 0);
      setCursor(nextCursor);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Couldn’t load more reports.");
    } finally { setPending(false); }
  }

  async function review(decision: Decision, restoreTarget?: "content" | "account") {
    if (!selected) return;
    const trimmedNote = modNote.trim();
    if (decision === "warn" && trimmedNote.length < 5) {
      setStatus("Enter a warning note between 5 and 300 characters.");
      return;
    }
    const reviewedId = selected.id;
    const targetKind = selected.target;
    const wasOpen = selected.status === "open";
    const nextStatus: Exclude<ReportStatus, "open"> = decision === "dismiss" ? "dismissed" : "resolved";
    if (live) {
      setPending(true);
      try {
        await changeCommunity({
          action: "reviewReport",
          reportId: reviewedId,
          decision,
          ...(trimmedNote ? { note: trimmedNote } : {}),
          ...(restoreTarget ? { restoreTarget } : {}),
        });
        if (decision !== "restore" && wasOpen) {
          if (tab === "open") {
            setReports((items) => items.filter((report) => report.id !== reviewedId));
          }
          setLiveOpenCount((count) => count === null ? null : Math.max(0, count - 1));
        }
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
    if (tab === "open" && decision !== "restore") {
      setSelectedId("");
    }
    resetRevealInputs();
    if (decision === "warn") {
      setStatus("Warning sent to the author.");
    } else if (decision === "suspend" && targetKind !== "account") {
      setStatus("Revealed author suspended.");
    } else if (decision === "restore" && restoreTarget === "account") {
      setStatus("Account suspension lifted.");
    } else if (decision === "restore") {
      setStatus("The report target was restored.");
    } else {
      setStatus(nextStatus === "resolved" ? `${reviewedId} actioned` : `${reviewedId} dismissed`);
    }
  }

  async function requestReveal(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || pending) return;
    const reason = revealReason.trim();
    if (reason.length < 10 || reason.length > 500) {
      setStatus("Enter a justification between 10 and 500 characters.");
      return;
    }
    setPending(true);
    try {
      const ref = certificateRef.trim();
      await postReveal({ action: "request", reportId: selected.id, reason, certificateRef: ref });
      setRevealReason("");
      setCertificateRef("");
      setReopenRevealForm(false);
      setRevision((value) => value + 1);
      setStatus("Identity reveal requested.");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "The identity reveal request could not be saved.");
    } finally {
      setPending(false);
    }
  }

  async function decideReveal(decision: "approve" | "reject") {
    if (!selected?.reveal || pending) return;
    const note = decisionNote.trim();
    if (decision === "reject" && note.length < 10) {
      setStatus("Enter a rejection rationale of at least 10 characters.");
      return;
    }
    setPending(true);
    try {
      await postReveal({ action: "decide", requestId: selected.reveal.id, decision, note });
      setDecisionNote("");
      setRevision((value) => value + 1);
      setStatus(decision === "approve" ? "Reveal approval recorded." : "Reveal request rejected.");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "The decision could not be saved.");
    } finally {
      setPending(false);
    }
  }

  async function viewRevealIdentity(requestId: string) {
    if (pending) return;
    setPending(true);
    try {
      const result = await postReveal({ action: "view", requestId }) as
        | { revealedIdentity?: { handle?: unknown; email?: unknown } | null; handle?: unknown; email?: unknown }
        | null;
      const candidate = result?.revealedIdentity ?? result;
      if (
        !candidate ||
        typeof candidate.handle !== "string" ||
        typeof candidate.email !== "string"
      ) {
        throw new Error("The revealed identity could not be loaded.");
      }
      const identity = { handle: candidate.handle, email: candidate.email };
      setViewedIdentities((current) => ({ ...current, [requestId]: identity }));
      setRevision((value) => value + 1);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "The revealed identity could not be loaded.");
    } finally {
      setPending(false);
    }
  }

  function renderRevealRequestForm() {
    return (
      <form className={styles.revealForm} onSubmit={requestReveal}>
        <label>
          <span>Justification for reveal</span>
          <textarea
            name="reason"
            minLength={10}
            maxLength={500}
            required
            rows={3}
            disabled={pending}
            value={revealReason}
            onChange={(event) => setRevealReason(event.target.value)}
            placeholder="Document why three-key identity reveal is necessary (10–500 characters)."
          />
        </label>
        <label>
          <span>Certificate reference (optional)</span>
          <input
            type="text"
            name="certificateRef"
            maxLength={120}
            disabled={pending}
            value={certificateRef}
            onChange={(event) => setCertificateRef(event.target.value)}
            placeholder="e.g. COSPOL-2026-001"
          />
        </label>
        <button type="submit" disabled={pending} className={styles.revealPrimary}>
          Request identity reveal
        </button>
      </form>
    );
  }

  return (
    <div className={styles.adminShell}>
      <aside className={styles.sidebar}>
        <Link href="/feed" className={styles.brand}>
          <span className="display-type">spill</span><i aria-hidden="true" />
        </Link>
        <p className={styles.deskLabel}>{keyholderOnly ? "Keyholder desk" : "Moderation desk"}</p>
        <nav aria-label="Moderation navigation">
          <button
            type="button"
            disabled={pending}
            className={tab === "open" ? styles.navActive : ""}
            onClick={() => switchTab("open")}
          >
            <Flag size={18} aria-hidden="true" />
            <span className={styles.navText}>Reports</span>
            {openCount !== null ? <span className={styles.navBadge}>{openCount}</span> : null}
          </button>
          <button
            type="button"
            disabled={pending}
            className={tab === "reviewed" ? styles.navActive : ""}
            onClick={() => switchTab("reviewed")}
          >
            <Check size={18} aria-hidden="true" />
            <span className={styles.navText}>Review history</span>
          </button>
          {live && canReveal ? (
            <button
              type="button"
              disabled={pending}
              className={tab === "reveals" ? styles.navActive : ""}
              onClick={() => switchTab("reveals")}
            >
              <KeyRound size={18} aria-hidden="true" />
              <span className={styles.navText}>Reveal requests</span>
              {pendingRevealCount > 0 ? <span className={styles.navBadge}>{pendingRevealCount}</span> : null}
            </button>
          ) : null}
          {live && canModerate ? (
            <Link className={styles.deskLink} href="/issues?desk=1">
              <MessageSquareText size={18} aria-hidden="true" />
              <span className={styles.navText}>Campus issues</span>
            </Link>
          ) : null}
        </nav>
        <div className={styles.sidebarFooter}>
          <ShieldCheck size={19} aria-hidden="true" />
          <span>
            <strong>{keyholderOnly ? "Keyholder desk" : live ? "Moderation desk" : "Preview mode"}</strong>
            <small>{keyholderOnly ? "Three-key reveal governance" : live ? "Shared campus queue" : "Saved on this device"}</small>
          </span>
        </div>
      </aside>

      <main className={styles.main}>
        <header className={styles.topbar}>
          <div>
            <Link href="/feed" aria-label="Back to Spill"><ArrowLeft size={19} aria-hidden="true" /></Link>
            <div>
              <h1 className="display-type">{tab === "reveals" ? "Reveal requests" : tab === "open" ? "Reports" : "Review history"}</h1>
              <p>{keyholderOnly ? "Three-key identity reveal review." : "Keep the conversation human."}</p>
            </div>
          </div>
          <span className={styles.modAvatar} aria-hidden="true">{keyholderOnly ? "K" : "M"}</span>
        </header>

        <section className={styles.workspace}>
          <div className={styles.queue}>
            <div className={styles.queueHeader}>
              <div><strong>{tab === "reveals" ? "Reveal requests" : tab === "open" ? "Review queue" : "Review history"}</strong><span>{visibleReports.length} {tab}</span></div>
              <label>
                <Search size={17} aria-hidden="true" />
                <span className="sr-only">Search reports</span>
                <input value={query} disabled={pending} onChange={(event) => setQuery(event.target.value)} placeholder="Search reports" />
              </label>
            </div>

            <div className={styles.reportList}>
              {visibleReports.map((report) => {
                const revealBadge = report.reveal
                  ? report.reveal.status === "pending"
                    ? {
                        label: `Reveal ${report.reveal.approvalsCount}/${report.reveal.requiredApprovals}${!report.reveal.viewerDecision ? " · Needs vote" : ""}`,
                        className: !report.reveal.viewerDecision ? styles.revealBadgeNeedsVote : styles.revealBadgePending,
                      }
                    : report.reveal.status === "approved"
                      ? {
                          label: `Reveal ${report.reveal.approvalsCount}/${report.reveal.requiredApprovals}`,
                          className: styles.revealBadgeApproved,
                        }
                      : {
                          label: "Reveal rejected",
                          className: styles.revealBadgeRejected,
                        }
                  : null;
                return (
                  <button
                    type="button"
                    key={report.id}
                    aria-current={report.id === selected?.id ? "true" : undefined}
                    className={report.id === selected?.id ? styles.reportActive : ""}
                    onClick={() => selectReport(report.id)}
                  >
                    <span className={`${styles.severity} ${styles[report.severity]}`} aria-hidden="true" />
                    <span className={styles.reportCopy}>
                      <span><strong>{report.reason}</strong><time>{report.age}</time></span>
                      <small>{report.content}</small>
                      <em>{report.id} · {report.reportedBy}</em>
                      {revealBadge ? (
                        <span className={`${styles.revealBadge} ${revealBadge.className}`}>
                          {revealBadge.label}
                        </span>
                      ) : null}
                    </span>
                    <ChevronRight size={18} aria-hidden="true" />
                  </button>
                );
              })}
              {!visibleReports.length ? (
                <div className={styles.clearQueue}>
                  <Check size={25} aria-hidden="true" />
                  <strong>{tab === "reveals" ? "No reveal requests found." : tab === "open" ? "Queue cleared." : "No reviewed reports found."}</strong>
                  <span>{query.trim() ? "Try a different search term." : tab === "reveals" ? "Identity reveal requests will appear here." : tab === "open" ? "No open reports right now." : "Reviewed reports will appear here."}</span>
                </div>
              ) : null}
              {live && cursor ? <button type="button" className={styles.loadMore} disabled={pending} onClick={loadMore}>Load more reports</button> : null}
            </div>
          </div>

          <aside className={styles.detail}>
            {selected ? (
              <>
                <div className={styles.detailTopline}>
                  <span className={`${styles.severityLabel} ${styles[selected.severity]}`}>{selected.severity} priority</span>
                  <span>{selected.id}</span>
                </div>
                <h2 className="display-type">{selected.reason}</h2>
                <p className={styles.reportMeta}>Reported by {selected.reportedBy} · {selected.age}</p>
                {selected.contentNote ? <p className={styles.evidenceMeta}>Content note: {selected.contentNote}</p> : null}
                {selected.parentPostContent ? (
                  <div className={styles.parentContext}>
                    <span>In reply to:</span>
                    <p>{selected.parentPostContent}</p>
                  </div>
                ) : null}
                <blockquote>{selected.content}</blockquote>
                {selected.image ? (
                  <div className={styles.evidenceImageWrap}>
                    <Image
                      src={selected.image}
                      alt="Reported spill attachment"
                      fill
                      unoptimized
                      sizes="(max-width: 940px) 100vw, 520px"
                    />
                  </div>
                ) : null}
                {selected.pollOptions?.length ? (
                  <div className={styles.evidencePoll}>
                    <span>Poll options</span>
                    <ul>
                      {selected.pollOptions.map((option, index) => (
                        <li key={`${index}-${option}`}>{option}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {selected.postId && !selected.targetDeleted ? (
                  <Link className={styles.threadLink} href={`/post/${selected.postId}`}>View thread</Link>
                ) : null}
                <dl>
                  <div><dt>{selected.target === "account" ? "Account" : "Author"}</dt><dd>{selected.author}</dd></div>
                </dl>
                <div className={styles.context}>
                  <EyeOff size={18} aria-hidden="true" />
                  <div><strong>Context check</strong><p>{selected.context}</p></div>
                </div>
                {selected.history?.length ? <ul aria-label="Moderation decisions">
                  {selected.history.map((item, index) => <li key={`${item.date}-${index}`}>
                    {item.action}{item.moderator ? ` · @${item.moderator}` : ""}{item.note ? ` — ${item.note}` : ""} · <time dateTime={item.date}>{new Date(item.date).toLocaleString()}</time>
                  </li>)}
                </ul> : null}
                {live && canModerate && (selected.status === "open" || selected.restorable || selected.canSuspendRevealedAuthor || selected.authorRestorable) ? (
                  <label className={styles.modNoteField}>
                    <span>Moderation note</span>
                    <input
                      type="text"
                      maxLength={300}
                      disabled={pending}
                      value={modNote}
                      onChange={(event) => setModNote(event.target.value)}
                      placeholder="Optional rationale (required to warn)"
                    />
                  </label>
                ) : null}
                {!live || canModerate ? (
                  selected.status === "open" ? (
                    <div className={styles.actions}>
                      <button type="button" disabled={pending} className={styles.resolve} onClick={() => review(selected.target === "account" ? "suspend" : "remove")}>
                        <ShieldCheck size={18} aria-hidden="true" /> {live ? selected.target === "account" ? "Suspend account" : `Remove ${selected.target ?? "spill"}` : isLocalReport ? "Resolve report" : "Remove & notify"}
                      </button>
                      <button type="button" disabled={pending} onClick={() => review("dismiss")}>
                        <X size={18} aria-hidden="true" /> Dismiss report
                      </button>
                      {live ? (
                        <button type="button" disabled={pending} onClick={() => review("warn")}>
                          Warn author
                        </button>
                      ) : null}
                      {live && selected.canSuspendRevealedAuthor ? (
                        <button type="button" disabled={pending} className={styles.resolve} onClick={() => review("suspend")}>
                          Suspend revealed author
                        </button>
                      ) : null}
                    </div>
                  ) : (selected.restorable || (live && (selected.canSuspendRevealedAuthor || selected.authorRestorable))) ? (
                    <div className={styles.actions}>
                      {selected.restorable ? (
                        <button
                          type="button"
                          disabled={pending}
                          onClick={() => review("restore", selected.target === "account" ? "account" : "content")}
                        >
                          Restore {selected.target}
                        </button>
                      ) : null}
                      {live && selected.canSuspendRevealedAuthor ? (
                        <button type="button" disabled={pending} className={styles.resolve} onClick={() => review("suspend")}>
                          Suspend revealed author
                        </button>
                      ) : null}
                      {live && selected.authorRestorable ? (
                        <button type="button" disabled={pending} onClick={() => review("restore", "account")}>
                          Lift account suspension
                        </button>
                      ) : null}
                    </div>
                  ) : null
                ) : null}
                {live && canReveal && selected.target === "spill" && selected.anonymousPost ? (
                  <section className={styles.revealPanel} aria-labelledby="reveal-panel-heading">
                    <div className={styles.revealHeader}>
                      <KeyRound size={17} aria-hidden="true" />
                      <h3 id="reveal-panel-heading">Three-key identity reveal</h3>
                    </div>
                    {!selected.reveal ? (
                      renderRevealRequestForm()
                    ) : (
                      <>
                        {selected.reveal.status === "pending" ? (
                          <>
                            <p className={styles.revealProgress}>
                              <strong>{selected.reveal.approvalsCount} of {selected.reveal.requiredApprovals} approvals</strong>
                            </p>
                            {selected.reveal.certificateRef ? (
                              <p className={styles.revealReason}>
                                <span>Certificate reference:</span> {selected.reveal.certificateRef}
                              </p>
                            ) : null}
                            <p className={styles.revealReason}>
                              <span>Justification:</span> {selected.reveal.reason}
                            </p>
                            {!selected.reveal.viewerDecision ? (
                              <div className={styles.revealDecisionBox}>
                                <label>
                                  <span>Decision note (required to reject, optional to approve)</span>
                                  <input
                                    type="text"
                                    maxLength={300}
                                    disabled={pending}
                                    value={decisionNote}
                                    onChange={(event) => setDecisionNote(event.target.value)}
                                    placeholder="Document rationale for the audit log"
                                  />
                                </label>
                                <div className={styles.revealActions}>
                                  <button
                                    type="button"
                                    disabled={pending}
                                    className={styles.revealApprove}
                                    onClick={() => decideReveal("approve")}
                                  >
                                    Approve reveal
                                  </button>
                                  <button
                                    type="button"
                                    disabled={pending}
                                    className={styles.revealReject}
                                    onClick={() => decideReveal("reject")}
                                  >
                                    Reject reveal
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <p className={styles.revealRecorded}>
                                Your decision ({selected.reveal.viewerDecision}) is recorded.
                              </p>
                            )}
                          </>
                        ) : selected.reveal.status === "approved" ? (
                          <>
                            <p className={styles.revealSuccessLabel}>
                              Authorized identity reveal ({selected.reveal.approvalsCount} of {selected.reveal.requiredApprovals} approvals)
                            </p>
                            {(() => {
                              const revealed = viewedIdentities[selected.reveal.id] ?? selected.reveal.revealedIdentity;
                              if (revealed) {
                                return (
                                  <dl className={styles.revealIdentity}>
                                    <div>
                                      <dt>Handle</dt>
                                      <dd>@{revealed.handle}</dd>
                                    </div>
                                    <div>
                                      <dt>Email</dt>
                                      <dd>{revealed.email}</dd>
                                    </div>
                                  </dl>
                                );
                              }
                              return (
                                <div className={styles.revealViewAction}>
                                  <button
                                    type="button"
                                    disabled={pending}
                                    className={styles.revealPrimary}
                                    onClick={() => viewRevealIdentity(selected.reveal!.id)}
                                  >
                                    View revealed identity
                                  </button>
                                </div>
                              );
                            })()}
                            {selected.reveal.certificateRef ? (
                              <p className={styles.revealReason}>
                                <span>Certificate reference:</span> {selected.reveal.certificateRef}
                              </p>
                            ) : null}
                            <p className={styles.revealReason}>
                              <span>Justification:</span> {selected.reveal.reason}
                            </p>
                          </>
                        ) : (
                          <>
                            <p className={styles.revealRejectedLabel}>
                              Reveal request rejected. Author identity remains sealed.
                            </p>
                            {selected.reveal.certificateRef ? (
                              <p className={styles.revealReason}>
                                <span>Certificate reference:</span> {selected.reveal.certificateRef}
                              </p>
                            ) : null}
                            <p className={styles.revealReason}>
                              <span>Justification:</span> {selected.reveal.reason}
                            </p>
                            <div className={styles.revealViewAction}>
                              <button
                                type="button"
                                disabled={pending}
                                className={styles.revealSecondary}
                                onClick={() => setReopenRevealForm((open) => !open)}
                              >
                                {reopenRevealForm ? "Cancel new request" : "Submit new reveal request"}
                              </button>
                            </div>
                            {reopenRevealForm ? renderRevealRequestForm() : null}
                          </>
                        )}
                        {selected.reveal.audit.length ? (
                          <ul className={styles.revealAudit} aria-label="Identity reveal audit log">
                            {selected.reveal.audit.map((entry, index) => (
                              <li key={`${entry.date}-${entry.event}-${index}`}>
                                <strong>{entry.event}</strong> · {entry.actor}
                                {entry.detail ? ` — ${entry.detail}` : ""} ·{" "}
                                <time dateTime={entry.date}>{new Date(entry.date).toLocaleString()}</time>
                              </li>
                            ))}
                          </ul>
                        ) : null}
                        {selected.reveal.previousAttempts?.length ? (
                          <details className={styles.previousAttempts}>
                            <summary>Previous reveal attempts ({selected.reveal.previousAttempts.length})</summary>
                            <div className={styles.previousAttemptsList}>
                              {selected.reveal.previousAttempts.map((attempt) => (
                                <div key={attempt.id} className={styles.previousAttemptItem}>
                                  <p className={styles.previousAttemptMeta}>
                                    <strong>{attempt.status}</strong> ·{" "}
                                    <time dateTime={attempt.createdAt}>{new Date(attempt.createdAt).toLocaleString()}</time>
                                  </p>
                                  <p className={styles.revealReason}>
                                    <span>Justification:</span> {attempt.reason}
                                  </p>
                                  {attempt.certificateRef ? (
                                    <p className={styles.revealReason}>
                                      <span>Certificate reference:</span> {attempt.certificateRef}
                                    </p>
                                  ) : null}
                                  {attempt.audit.length ? (
                                    <ul className={styles.revealAudit} aria-label="Previous attempt audit log">
                                      {attempt.audit.map((entry, index) => (
                                        <li key={`${attempt.id}-${entry.date}-${entry.event}-${index}`}>
                                          <strong>{entry.event}</strong> · {entry.actor}
                                          {entry.detail ? ` — ${entry.detail}` : ""} ·{" "}
                                          <time dateTime={entry.date}>{new Date(entry.date).toLocaleString()}</time>
                                        </li>
                                      ))}
                                    </ul>
                                  ) : null}
                                </div>
                              ))}
                            </div>
                          </details>
                        ) : null}
                      </>
                    )}
                  </section>
                ) : null}
              </>
            ) : (
              <div className={styles.detailEmpty}><ShieldCheck size={34} aria-hidden="true" /><h2 className="display-type">Nothing to review.</h2></div>
            )}
          </aside>
        </section>
      </main>
      <div className={`${styles.toast} ${status ? styles.toastVisible : ""}`} role="status">{status}</div>
    </div>
  );
}

