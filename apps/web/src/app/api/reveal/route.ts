import { canApproveReveal, getSpillSession, isLiveMode, isSpillRequestOrigin } from "@/server/auth";
import { enforceHourlyLimit } from "@/server/rate-limit";
import { decideIdentityReveal, requestIdentityReveal, viewRevealedIdentity } from "@/server/reveal";

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const MAX_BODY_BYTES = 10_000;

function error(status: number, code: string, message: string) {
  return Response.json({ error: { code, message } }, { status });
}

function validId(value: unknown): value is string {
  return typeof value === "string" && uuid.test(value);
}

export async function POST(request: Request) {
  if (!isLiveMode()) {
    return error(404, "NOT_FOUND", "Shared data is unavailable in this demo.");
  }
  if (!isSpillRequestOrigin(request)) {
    return error(403, "FORBIDDEN", "This request must come from Spill.");
  }
  if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
    return error(415, "INVALID_INPUT", "Send a JSON request.");
  }

  let body: Record<string, unknown>;
  try {
    if (Number(request.headers.get("content-length")) > MAX_BODY_BYTES) {
      return error(413, "TOO_LARGE", "This request is too large.");
    }
    const raw = await request.text();
    if (Buffer.byteLength(raw) > MAX_BODY_BYTES) {
      return error(413, "TOO_LARGE", "This request is too large.");
    }
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Invalid body");
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return error(400, "INVALID_INPUT", "Check the information you entered.");
  }

  try {
    const session = await getSpillSession(request.headers);
    if (!session) {
      return error(401, "SIGN_IN_REQUIRED", "Log in to continue.");
    }
    if (!canApproveReveal(session.user)) {
      return error(403, "FORBIDDEN", "This account is not an authorized identity reveal keyholder.");
    }

    const { action } = body;

    if (action === "request") {
      if (!(await enforceHourlyLimit(session.user.id, "revealRequest", 10))) {
        return error(429, "RATE_LIMITED", "You’ve reached the hourly limit for this action. Try later.");
      }
      const reportId = body.reportId;
      const reason = typeof body.reason === "string" ? body.reason.trim() : "";
      if (!validId(reportId) || reason.length < 10 || reason.length > 500) {
        return error(400, "INVALID_INPUT", "Enter a justification between 10 and 500 characters.");
      }
      let certificateRef: string | null = null;
      if (body.certificateRef !== undefined && body.certificateRef !== null) {
        if (typeof body.certificateRef !== "string" || body.certificateRef.trim().length > 120) {
          return error(400, "INVALID_INPUT", "Enter an authorization reference of up to 120 characters.");
        }
        certificateRef = body.certificateRef.trim() || null;
      }
      const result = await requestIdentityReveal(reportId, session.user.id, reason, certificateRef);
      return result.ok ? new Response(null, { status: 204 }) : error(result.status, result.code, result.message);
    }

    if (action === "decide") {
      if (!(await enforceHourlyLimit(session.user.id, "revealDecide", 30))) {
        return error(429, "RATE_LIMITED", "You’ve reached the hourly limit for this action. Try later.");
      }
      const { requestId, decision } = body;
      if (!validId(requestId) || (decision !== "approve" && decision !== "reject")) {
        return error(400, "INVALID_INPUT", "Choose a valid reveal decision.");
      }
      if (body.note !== undefined && typeof body.note !== "string") {
        return error(400, "INVALID_INPUT", "Enter a note of up to 300 characters.");
      }
      const note = typeof body.note === "string" ? body.note.trim() : "";
      if (decision === "reject") {
        if (note.length < 10 || note.length > 300) {
          return error(400, "INVALID_INPUT", "Enter a rejection rationale between 10 and 300 characters.");
        }
      } else if (note.length > 300) {
        return error(400, "INVALID_INPUT", "Enter a note of up to 300 characters.");
      }
      const result = await decideIdentityReveal(requestId, session.user.id, decision, note);
      return result.ok ? new Response(null, { status: 204 }) : error(result.status, result.code, result.message);
    }

    if (action === "view") {
      if (!(await enforceHourlyLimit(session.user.id, "revealView", 30))) {
        return error(429, "RATE_LIMITED", "You’ve reached the hourly limit for this action. Try later.");
      }
      const { requestId } = body;
      if (!validId(requestId)) {
        return error(400, "INVALID_INPUT", "Choose a valid reveal request.");
      }
      const result = await viewRevealedIdentity(requestId, session.user.id);
      return result.ok
        ? Response.json({ revealedIdentity: result.revealedIdentity }, { headers: { "Cache-Control": "no-store" } })
        : error(result.status, result.code, result.message);
    }

    return error(400, "INVALID_INPUT", "Choose a supported action.");
  } catch {
    return error(503, "UNAVAILABLE", "Identity reveal is temporarily unavailable.");
  }
}
