import Link from "next/link";
import type { PublicationError } from "@/lib/community-client";

export function PublicationFeedback({ error, className, onPrivateReview, onRewrite }: {
  error: PublicationError;
  className?: string;
  onPrivateReview?: () => void;
  onRewrite?: (text: string) => void;
}) {
  const rewrite = error.suggestedRewrite;
  return (
    <div className={className}>
      <p role="alert">{error.message}</p>
      {error.decision === "private_review" ? <Link href="/issues" onClick={onPrivateReview}>Open private Campus issues</Link> : null}
      {rewrite && onRewrite ? <button type="button" onClick={() => onRewrite(rewrite)}>Use suggested rewrite</button> : null}
    </div>
  );
}
