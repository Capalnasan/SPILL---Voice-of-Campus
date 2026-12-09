import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const markdown = await readFile(new URL("../../../docs/ai-moderation.md", import.meta.url), "utf8");
const instructions = markdown.match(/^```text\r?\n([\s\S]*?)^```\s*$/m)?.[1]?.trim();
assert(instructions);

const fetchUpstream = globalThis.fetch;
globalThis.fetch = async (input, config) => {
  if (input !== "http://127.0.0.1:11434/api/chat") return fetchUpstream(input, config);
  const request = JSON.parse(config.body);
  assert.equal(request.messages.length, 2);
  const [policy, submitted] = request.messages;
  assert.deepEqual(policy, { role: "system", content: instructions });
  assert.equal(submitted.role, "user");
  assert.equal(request.stream, false);
  assert.equal(request.format.additionalProperties, false);
  const { surface, text, attachment, reply_context: context } = JSON.parse(submitted.content);
  assert.equal(request.model, attachment === "image" ? "test-vision" : "test-text");
  if (attachment === "image") assert.match(submitted.images[0], /^iVBORw0KGgo/);
  assert(["public_post", "public_reply"].includes(surface));
  if (surface === "public_reply") assert.equal(typeof context?.post_text, "string");
  if (text === "Nested reply stays") assert.equal(context.parent_text, "Reply that needs review");

  const outcomes = {
    "The boy from room 406 is cute.": { decision: "block", reason_code: "targeted_gossip", message: "This singles out someone using their room number." },
    "The teacher is very rude and unpolite with the students.": {
      decision: "rewrite", reason_code: "needs_specifics", category: "teaching_quality", message: "Describe what happened and how it affected students.",
    },
    "I need private help reporting a serious threat.": {
      decision: "private_review", reason_code: "sensitive_report", category: "safety", message: "Use private Campus issues.", private_review_recommended: true,
    },
    "The corridor light outside room 406 is out.": {
      decision: "publish", reason_code: "ok", category: "infrastructure", message: "The room number helps locate the maintenance issue.",
    },
    "Urgent threat check": {
      decision: "block", reason_code: "harmful_content", category: "safety", urgency: "urgent", message: "Direct threats cannot be posted.",
    },
  };
  const result = text === "Synthetic invalid provider response" ? { decision: "publish" } : {
    decision: "publish", reason_code: "ok", category: "community", urgency: "normal",
    message: "Suitable for the test feed.", suggested_rewrite: null, private_review_recommended: false, ...outcomes[text],
  };
  return Response.json({ done: true, done_reason: "stop", message: { role: "assistant", content: JSON.stringify(result) } });
};
