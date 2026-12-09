"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { changeCommunity } from "@/lib/community-client";
import { isReportReason, localReportsRepository, reportReasons } from "@/repositories/local-reports-repository";
import type { Post } from "@/types/models";
import styles from "./post-card.module.css";

export function PostActionDialog({ action, post, live, target = "spill", replyId, onClose, onDelete, onReport }: {
  action: "report" | "delete";
  post: Post;
  live: boolean;
  target?: "spill" | "reply" | "account";
  replyId?: string;
  onClose: () => void;
  onDelete?: () => void | Promise<boolean>;
  onReport: (feedback: string) => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const isReport = action === "report";
  const title = isReport ? `Report ${target}` : "Delete spill?";

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    headingRef.current?.focus();
    return () => dialog?.close();
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!isReport) {
      setPending(true);
      const deleted = await onDelete?.();
      if (deleted === false) {
        setError("This spill could not be deleted. Try again.");
        setPending(false);
      }
      return;
    }

    const reason = new FormData(event.currentTarget).get("reason");
    if (!isReportReason(reason)) return;
    if (live) {
      setPending(true);
      try {
        await changeCommunity(target === "account"
          ? { action: "reportAccount", handle: post.author, reason }
          : { action: "report", postId: post.id, reason, replyId });
        onReport("Report sent to Spill moderation.");
      } catch (error) {
        setError(error instanceof Error ? error.message : "Your report could not be sent.");
        setPending(false);
      }
      return;
    }
    const result = localReportsRepository.submit({
      postId: post.id,
      content: post.content,
      author: post.anonymous ? "Anonymous" : post.author,
      reason,
    });
    if (result === "error") {
      setError("Your report could not be saved on this device. Try again.");
      return;
    }
    onReport(result === "saved" ? "Report saved on this device for preview." : "This spill already has an open report on this device.");
  }

  return (
    <dialog
      ref={dialogRef}
      className={styles.actionDialog}
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        if (!pending) onClose();
      }}
      onClick={(event) => {
        if (!pending && event.target === dialogRef.current) onClose();
      }}
    >
      <form onSubmit={submit}>
        <h2 className="display-type" ref={headingRef} tabIndex={-1}>{title}</h2>
        <p>{isReport
          ? live ? `Choose a reason to report this ${target} to moderators.` : "This preview saves reports in this browser’s moderation queue."
          : live ? "The spill and its replies will disappear from the community." : "This removes the spill and its replies from this device."}</p>
        {isReport ? (
          <label>Reason
            <select name="reason" defaultValue="" required>
              <option value="" disabled>Choose a reason</option>
              {reportReasons.map((reason) => <option key={reason}>{reason}</option>)}
            </select>
          </label>
        ) : null}
        {error ? <p role="alert">{error}</p> : null}
        <footer>
          <button type="button" disabled={pending} onClick={onClose}>Cancel</button>
          <button type="submit" disabled={pending} className={isReport ? styles.reportAction : styles.confirmDelete}>
            {isReport ? live ? "Send report" : "Save report" : "Delete spill"}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
