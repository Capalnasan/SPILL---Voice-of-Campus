// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { reviewPublication } from "../server/publication-review";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("uses Ollama with a legacy key and rejects failed or inconsistent reviews", async () => {
  vi.stubEnv("SPILL_GEMINI_API_KEY", "dummy");
  vi.stubEnv("SPILL_OLLAMA_CHAT_URL", "");
  vi.stubEnv("SPILL_OLLAMA_HOST", "127.0.0.1");
  vi.stubEnv("SPILL_OLLAMA_PORT", "11434");
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const draft = { surface: "public_post" as const, content: "Library hours?" };
  const result = {
    decision: "publish", reason_code: "ok", category: "community", urgency: "normal",
    message: "Suitable.", suggested_rewrite: null, private_review_recommended: false,
  };
  const response = (content: string) => Response.json({
    done: true, done_reason: "stop", message: { role: "assistant", content },
  });
  const request = vi.fn()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce(response("bad JSON"))
    .mockResolvedValueOnce(response(JSON.stringify({ ...result, reason_code: "privacy_violation" })))
    .mockResolvedValueOnce(response(JSON.stringify(result)));
  vi.stubGlobal("fetch", request);
  for (let i = 0; i < 3; i++) expect(await reviewPublication(draft)).toBeNull();
  expect(await reviewPublication(draft)).toMatchObject({ decision: "publish" });
  expect(request.mock.calls.map(([url]) => url)).toEqual(Array(4).fill("http://127.0.0.1:11434/api/chat"));
});

const { query, transaction } = vi.hoisted(() => ({ query: vi.fn(), transaction: vi.fn() }));
vi.mock("@/server/auth", () => ({
  isLiveMode: () => true,
  isSpillRequestOrigin: () => true,
  getSpillSession: async () => ({ user: { id: "synthetic" } }),
}));
vi.mock("@/server/db", () => ({ getDatabase: () => ({ query }), inTransaction: transaction }));
vi.mock("@/server/rate-limit", () => ({ enforceHourlyLimit: async () => true }));
vi.mock("@/server/community", () => ({ loadCommunity: vi.fn() }));
vi.mock("@/server/moderation", () => ({ listModeration: vi.fn(), reviewReport: vi.fn() }));

it.each(["createPost", "editPost", "reply"])("keeps %s unpublished when Ollama is offline", async (action) => {
  const { POST } = await import("@/app/api/community/route");
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
  query.mockResolvedValue({ rows: [{ post_text: "Where is the lab?", parent_text: null,
    content_note: null, poll_options: null, image: null }] });
  const result = await POST(new Request("http://localhost/api/community", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, postId: "11111111-1111-4111-8111-111111111111",
      content: "Library hours?", anonymous: true }),
  }));
  expect(result.status).toBe(503);
  expect(await result.json()).toMatchObject({ error: { code: "MODERATION_UNAVAILABLE" } });
  expect(transaction).not.toHaveBeenCalled();
  expect(query).toHaveBeenCalledTimes(action === "createPost" ? 0 : 1);
  for (const [sql] of query.mock.calls) expect(sql.trim()).toMatch(/^SELECT /);
});
