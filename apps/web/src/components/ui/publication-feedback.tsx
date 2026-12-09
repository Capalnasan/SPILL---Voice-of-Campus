import Link from "next/link";
import type { PublicationError } from "@/lib/community-client";
import { postCategoryToIssueCategory } from "@/lib/post-topics";

export function PublicationFeedback({ error, className, onPrivateReview, onRewrite }: {
  error: PublicationError;
  className?: string;
  onPrivateReview?: () => void;
  onRewrite?: (text: string) => void;
}) {
  const rewrite = error.suggestedRewrite;
  const issueCategory = postCategoryToIssueCategory(error.category);
  const issuesHref = issueCategory
    ? `/issues?sensitive=1&category=${encodeURIComponent(issueCategory)}`
    : "/issues?sensitive=1";
  return (
    <div className={className}>
      <p role="alert">{error.message}</p>
      {error.urgency === "urgent" ? (
        <p>If anyone is in immediate danger, contact campus security or local emergency services right away.</p>
      ) : null}
      {error.decision === "private_review" ? <Link href={issuesHref} onClick={onPrivateReview}>Open private Campus issues</Link> : null}
      {rewrite && onRewrite ? <button type="button" onClick={() => onRewrite(rewrite)}>Use suggested rewrite</button> : null}
    </div>
  );
}
