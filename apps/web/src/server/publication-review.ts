import { readFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";

const decisions = ["publish", "rewrite", "block", "private_review"] as const;
const reasons = ["ok", "needs_specifics", "remove_identifiers", "off_topic", "targeted_gossip", "harassment_or_hate",
  "privacy_violation", "spam_or_scam", "harmful_content", "sensitive_report", "insufficient_review_context"] as const;
const categories = ["teaching_quality", "exams_and_grading", "administration", "infrastructure", "safety", "communication", "community", null] as const;
const properties = {
  decision: { type: "string", enum: decisions },
  reason_code: { type: "string", enum: reasons },
  category: { type: ["string", "null"], enum: categories },
  urgency: { type: "string", enum: ["normal", "urgent"] },
  message: { type: "string" },
  suggested_rewrite: { type: ["string", "null"] },
  private_review_recommended: { type: "boolean" },
};

const schema = { type: "object", additionalProperties: false, properties, required: Object.keys(properties) };

type PublicationReview = {
  decision: typeof decisions[number];
  message: string;
  suggested_rewrite: string | null;
};

type Draft = {
  surface: "public_post" | "public_reply";
  content: string;
  contentNote?: string | null;
  pollOptions?: string[] | null;
  image?: Buffer | null;
  replyContext?: { post_text: string; parent_text: string | null };
};

function parseDecision(value: unknown): PublicationReview | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const result = value as Record<string, unknown>;
  if (Object.keys(result).length !== schema.required.length || !schema.required.every((key) => Object.hasOwn(result, key))) return null;
  const decision = decisions.find((item) => item === result.decision);
  const reason = reasons.find((item) => item === result.reason_code);
  if (!decision || !reason || !categories.some((item) => item === result.category)
    || (result.urgency !== "normal" && result.urgency !== "urgent")
    || (decision === "publish" && (reason !== "ok" || result.urgency !== "normal"))
    || (decision !== "publish" && reason === "ok")
    || result.private_review_recommended !== (decision === "private_review")
    || typeof result.message !== "string" || !result.message.trim() || result.message.length > 700) return null;

  const rewrite = result.suggested_rewrite;
  if (rewrite !== null && (decision !== "rewrite" || typeof rewrite !== "string" || !rewrite.trim() || rewrite.length > 500)) return null;
  return { decision, message: result.message.trim(), suggested_rewrite: rewrite === null ? null : rewrite.trim() };
}

export async function reviewPublication(draft: Draft): Promise<PublicationReview | null> {
  try {
    const markdown = await readFile(join(process.cwd(), "..", "..", "docs", "ai-moderation.md"), "utf8");
    const prompt = markdown.match(/^```text\r?\n([\s\S]*?)^```\s*$/m)?.[1]?.trim();
    if (!prompt) return null;

    const content = JSON.stringify({
      surface: draft.surface,
      text: draft.content,
      content_note: draft.contentNote ?? null,
      poll: draft.pollOptions ? { question: draft.content, options: draft.pollOptions } : null,
      attachment: draft.image ? "image" : "none",
      reply_context: draft.replyContext,
    });
    const model = draft.image
      ? process.env.SPILL_OLLAMA_VISION_MODEL?.trim() || "qwen3-vl:4b-instruct"
      : process.env.SPILL_OLLAMA_TEXT_MODEL?.trim() || "nemotron-3-nano:4b";
    const images = draft.image ? [(await sharp(draft.image).png().toBuffer()).toString("base64")] : undefined;

    const port = Number(process.env.SPILL_OLLAMA_PORT || 11434);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
    const response = await fetch(`http://127.0.0.1:${port}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(150_000),
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: prompt },
          { role: "user", content, images },
        ],
        stream: false,
        think: false,
        format: schema,
        options: { temperature: 0, num_ctx: 8192, num_predict: 600, ...(draft.image ? {} : { num_batch: 128 }) },
      }),
    });
    if (!response.ok) {
      console.warn("Spill publication review provider returned HTTP", response.status);
      return null;
    }
    const result = await response.json();
    if (result.done !== true || result.done_reason !== "stop" || result.message?.role !== "assistant"
      || typeof result.message.content !== "string") return null;
    return parseDecision(JSON.parse(result.message.content));
  } catch {
    console.warn("Spill publication review could not be completed.");
    return null;
  }
}
