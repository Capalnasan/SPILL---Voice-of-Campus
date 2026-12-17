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

export type PublicationCategory = (typeof categories)[number];
export type PublicationUrgency = "normal" | "urgent";

export type PublicationReview = {
  decision: typeof decisions[number];
  category: PublicationCategory;
  urgency: PublicationUrgency;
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

const allowedOllamaHosts = new Set(["127.0.0.1", "localhost", "host.docker.internal"]);

function parseDecision(value: unknown): PublicationReview | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const result = value as Record<string, unknown>;
  if (Object.keys(result).length !== schema.required.length || !schema.required.every((key) => Object.hasOwn(result, key))) return null;
  const decision = decisions.find((item) => item === result.decision);
  const reason = reasons.find((item) => item === result.reason_code);
  const hasCategory = categories.some((item) => item === result.category);
  const urgency: PublicationUrgency | null =
    result.urgency === "normal" || result.urgency === "urgent" ? result.urgency : null;
  if (!decision || !reason || !hasCategory || !urgency
    || (decision === "publish" && (reason !== "ok" || urgency !== "normal"))
    || (decision !== "publish" && reason === "ok")
    || result.private_review_recommended !== (decision === "private_review")
    || typeof result.message !== "string" || !result.message.trim() || result.message.length > 700) return null;

  const rewrite = result.suggested_rewrite;
  if (rewrite !== null && (decision !== "rewrite" || typeof rewrite !== "string" || !rewrite.trim() || rewrite.length > 500)) return null;
  const category = result.category as PublicationCategory;
  return { decision, category, urgency, message: result.message.trim(), suggested_rewrite: rewrite === null ? null : rewrite.trim() };
}

async function loadModerationDoc(): Promise<string> {
  try {
    return await readFile(join(process.cwd(), "..", "..", "docs", "ai-moderation.md"), "utf8");
  } catch {
    return await readFile(join(process.cwd(), "docs", "ai-moderation.md"), "utf8");
  }
}

export async function reviewPublication(draft: Draft): Promise<PublicationReview | null> {
  try {
    const markdown = await loadModerationDoc();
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
    const geminiKey = process.env.SPILL_GEMINI_API_KEY?.trim();
    if (geminiKey) {
      const model = process.env.SPILL_GEMINI_MODEL?.trim() || "gemini-3.1-flash-lite";
      if (!/^gemini-[a-z0-9.-]+$/.test(model)) return null;
      const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [{ text: content }];
      if (draft.image) {
        parts.push({ inlineData: { mimeType: "image/png", data: (await sharp(draft.image).png().toBuffer()).toString("base64") } });
      }
      const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": geminiKey },
        redirect: "error",
        signal: AbortSignal.timeout(90_000),
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: prompt }] },
          contents: [{ role: "user", parts }],
          generationConfig: { responseMimeType: "application/json", responseJsonSchema: schema, temperature: 0, maxOutputTokens: 4096 },
        }),
      });
      if (!response.ok) {
        console.warn("Spill publication review provider returned HTTP", response.status);
        return null;
      }
      const result = await response.json();
      const candidate = result.candidates?.[0];
      if (candidate?.finishReason !== "STOP" || candidate.content?.role !== "model" || !Array.isArray(candidate.content.parts)) return null;
      const output = candidate.content.parts
        .filter((part: { thought?: boolean; text?: string }) => !part.thought && typeof part.text === "string")
        .map((part: { text: string }) => part.text).join("");
      return parseDecision(JSON.parse(output));
    }
    const model = draft.image
      ? process.env.SPILL_OLLAMA_VISION_MODEL?.trim() || "qwen3-vl:4b-instruct"
      : process.env.SPILL_OLLAMA_TEXT_MODEL?.trim() || "nemotron-3-nano:4b";
    const images = draft.image ? [(await sharp(draft.image).png().toBuffer()).toString("base64")] : undefined;

    const hostedUrl = process.env.SPILL_OLLAMA_CHAT_URL?.trim();
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    let endpoint: string;
    if (hostedUrl) {
      const url = new URL(hostedUrl);
      const clientId = process.env.SPILL_OLLAMA_ACCESS_CLIENT_ID?.trim();
      const clientSecret = process.env.SPILL_OLLAMA_ACCESS_CLIENT_SECRET?.trim();
      if (url.protocol !== "https:" || url.port || url.pathname !== "/api/chat"
        || url.username || url.password || url.search || url.hash || !clientId || !clientSecret) return null;
      headers["CF-Access-Client-Id"] = clientId;
      headers["CF-Access-Client-Secret"] = clientSecret;
      endpoint = url.href;
    } else {
      const host = process.env.SPILL_OLLAMA_HOST?.trim() || "127.0.0.1";
      const port = Number(process.env.SPILL_OLLAMA_PORT || 11434);
      if (!allowedOllamaHosts.has(host) || !Number.isInteger(port) || port < 1 || port > 65535) return null;
      endpoint = `http://${host}:${port}/api/chat`;
    }
    const response = await fetch(endpoint, {
      method: "POST",
      headers,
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
  } catch (failure) {
    console.warn("Spill publication review could not be completed.", failure instanceof Error ? failure.name : "UnknownError");
    return null;
  }
}
