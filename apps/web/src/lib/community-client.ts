export type PublicationError = { ok: false; message: string; decision?: "rewrite" | "block" | "private_review"; suggestedRewrite?: string };
export type PublicationResult = { ok: true } | PublicationError;

export class CommunityError extends Error {
  constructor(message: string, readonly decision?: PublicationError["decision"], readonly suggestedRewrite?: string) {
    super(message);
  }
}

export async function changeCommunity(change: Record<string, unknown>) {
  const response = await fetch("/api/community", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(change),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    const decision = body?.error?.decision;
    const moderationDecision = decision === "rewrite" || decision === "block" || decision === "private_review" ? decision : undefined;
    throw new CommunityError(body?.error?.message ?? "This change could not be saved. Try again.", moderationDecision,
      moderationDecision === "rewrite" && typeof body?.error?.suggestedRewrite === "string" ? body.error.suggestedRewrite : undefined);
  }
}
