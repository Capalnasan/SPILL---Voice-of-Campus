import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";
import sharp from "sharp";
import { chromium, expect } from "@playwright/test";

const webDirectory = fileURLToPath(new URL("../", import.meta.url));
try { process.loadEnvFile(new URL("../.env.local", import.meta.url)); } catch (error) {
  if (error.code !== "ENOENT") throw error;
}
const adminUrl = process.env.DATABASE_URL ?? "postgresql://spill:spill-local@127.0.0.1:55432/spill";
assert.match(adminUrl, /^postgres(?:ql)?:\/\/[^/]+@(127\.0\.0\.1|localhost)(:\d+)?\//, "Live tests require local PostgreSQL.");
const suffix = randomBytes(5).toString("hex");
const databaseName = `spill_test_${suffix}`;
const testUrl = new URL(adminUrl);
testUrl.pathname = `/${databaseName}`;
const admin = new pg.Pool({ connectionString: adminUrl });
const origin = "http://127.0.0.1:3199";
const mail = "http://127.0.0.1:8025/api/v1";
const password = "Spill-local-browser-test-2026!";
const moderatorEmail = `moderator-${suffix}@spill.test`;
const reviewerEmail = `reviewer-${suffix}@spill.test`;
const messageIds = [];
const env = { ...process.env, SPILL_MODE: "live", SPILL_MAILPIT: "1", DATABASE_URL: testUrl.href,
  BETTER_AUTH_URL: origin, BETTER_AUTH_SECRET: randomBytes(32).toString("base64url"),
  SPILL_MODERATOR_EMAILS: `${moderatorEmail},${reviewerEmail}`, SPILL_SENSITIVE_REVIEWER_EMAILS: moderatorEmail, SPILL_ALLOWED_EMAIL_DOMAINS: "",
  SPILL_OLLAMA_PORT: "11434", SPILL_OLLAMA_TEXT_MODEL: "test-text", SPILL_OLLAMA_VISION_MODEL: "test-vision" };
delete env.VERCEL_ENV;
let server;
let browser;
let testDatabase;
let databaseCreated = false;

function node(args) {
  return spawn(process.execPath, args, { cwd: webDirectory, env, stdio: "inherit" });
}

async function until(get, label) {
  for (let attempt = 0; attempt < 60; attempt++) {
    const result = await get();
    if (result) return result;
    await delay(250);
  }
  throw new Error(`Timed out waiting for ${label}.`);
}

async function verificationLink(email) {
  return until(async () => {
    const response = await fetch(`${mail}/search?query=${encodeURIComponent(`to:${email}`)}`);
    assert(response.ok, "Mailpit is unavailable.");
    const { messages } = await response.json();
    if (!messages.length) return null;
    const id = messages[0].ID;
    messageIds.push(id);
    const { Text } = await (await fetch(`${mail}/message/${id}`)).json();
    const link = Text.match(/https?:\/\/[^\s]+/)?.[0];
    assert(link && new URL(link).origin === origin);
    return link;
  }, "a verification email");
}

async function register(name, email = `${name}-${suffix}@spill.test`) {
  const context = await browser.newContext({ baseURL: origin });
  const signUp = () => context.request.post("/api/auth/sign-up/email", {
    headers: { origin }, data: { name: `${name}-${suffix}`, email, password, callbackURL: "/feed" },
  });
  let response = await signUp();
  if (response.status() === 429) {
    const seconds = Number(response.headers()["x-retry-after"] ?? response.headers()["retry-after"]) || 10;
    await delay(Math.min(seconds + 1, 60) * 1000);
    response = await signUp();
  }
  assert.equal(response.status(), 200, await response.text());
  const verified = await context.request.get(await verificationLink(email));
  assert.equal(new URL(verified.url()).pathname, "/feed");
  return context;
}

async function change(context, data, status = 204) {
  const result = await context.request.post("/api/community", { headers: { origin }, data });
  const text = await result.text();
  assert.equal(result.status(), status, text);
  return text ? JSON.parse(text) : null;
}

async function community(context, params = "") {
  const result = await context.request.get(`/api/community${params}`);
  assert.equal(result.status(), 200, await result.text());
  return result.json();
}

try {
  assert((await fetch("http://127.0.0.1:8025/readyz")).ok, "Start Mailpit before running live tests.");
  await admin.query(`CREATE DATABASE "${databaseName}"`);
  databaseCreated = true;
  const child = node(["scripts/migrate.mjs"]);
  const code = await new Promise((resolve, reject) => { child.once("exit", resolve); child.once("error", reject); });
  assert.equal(code, 0, "Disposable database migration failed.");
  const require = createRequire(import.meta.url);
  server = node(["--import", new URL("./mock-publication-provider.mjs", import.meta.url).href,
    require.resolve("next/dist/bin/next"), "start", "--hostname", "127.0.0.1", "--port", "3199"]);
  await until(() => fetch(`${origin}/api/auth/ok`).then((response) => response.ok).catch(() => false), "the live app");
  assert.equal((await fetch(`${origin}/api/community`)).status, 401);
  browser = await chromium.launch();
  const author = await register("author");
  const member = await register("member");
  const moderator = await register("moderator", moderatorEmail);
  const reviewer = await register("reviewer", reviewerEmail);
  testDatabase = new pg.Pool({ connectionString: testUrl.href });

  const blockedDraft = "The boy from room 406 is cute.";
  const vagueDraft = "The teacher is very rude and unpolite with the students.";
  const moderated = (content) => change(author, { action: "createPost", content, anonymous: true }, 422);
  assert.equal((await moderated(blockedDraft)).error.decision, "block");
  assert.equal((await moderated(vagueDraft)).error.decision, "rewrite");
  assert.equal((await moderated("I need private help reporting a serious threat.")).error.decision, "private_review");
  await change(author, { action: "createPost", content: "Synthetic invalid provider response", anonymous: true }, 503);
  assert.equal((await community(author)).posts.length, 0);
  const composerPage = await author.newPage();
  await composerPage.goto("/feed");
  await composerPage.getByRole("button", { name: /what.s on your mind/i }).click();
  const composer = composerPage.getByRole("dialog", { name: "Create a spill" });
  await composer.getByLabel("Your spill").fill(blockedDraft);
  await composer.getByRole("button", { name: "Post", exact: true }).click();
  await expect(composer.getByRole("alert")).toHaveText("This singles out someone using their room number.");
  await expect(composer.getByLabel("Your spill")).toHaveValue(blockedDraft);
  await composerPage.close();

  const photo = await sharp({ create: { width: 16, height: 16, channels: 3, background: "#ffffff" } }).png().toBuffer();
  await change(author, { action: "createPost", content: "Old searchable signal", anonymous: true,
    image: `data:image/png;base64,${photo.toString("base64")}` });
  const post = (await community(author)).posts[0];
  assert(post.ownedByViewer);
  assert.equal((await change(author, { action: "editPost", postId: post.id, content: vagueDraft }, 422)).error.decision, "rewrite");
  assert.equal((await change(member, { action: "reply", postId: post.id, content: blockedDraft }, 422)).error.decision, "block");
  await change(member, { action: "deletePost", postId: post.id }, 404);
  await change(member, { action: "reply", postId: post.id, content: "Reply that needs review" });
  const conversation = (context) => community(context, `?postId=${post.id}`);
  const reply = (await conversation(member)).replies[0];
  await change(author, { action: "reply", postId: post.id, parentId: reply.id, content: "Nested reply stays" });
  const page = await author.newPage();
  await page.goto(`/post/${post.id}`);
  await page.getByRole("button", { name: new RegExp(`Report reply by member-${suffix}`) }).click();
  const dialog = page.getByRole("dialog", { name: "Report reply" });
  await dialog.getByLabel("Reason").selectOption("Spam");
  await dialog.getByRole("button", { name: "Send report" }).click();
  await expect(page.getByText("Report sent to Spill moderation.")).toBeVisible();
  assert.equal((await member.request.get("/api/community?moderation=1")).status(), 403);
  const queueURL = "?moderation=1";
  const report = (await community(moderator, queueURL)).items[0];
  assert.equal(report.target, "reply");
  await change(member, { action: "reviewReport", reportId: report.id, decision: "remove" }, 403);
  const adminPage = await moderator.newPage();
  await adminPage.goto("/admin");
  await adminPage.getByRole("button", { name: "Remove reply" }).click();
  await expect(adminPage.getByRole("heading", { name: "Nothing to review." })).toBeVisible();
  assert((await conversation(author)).replies.find((item) => item.id === reply.id).deleted);
  assert((await conversation(author)).replies.some((item) => item.content === "Nested reply stays"));
  await adminPage.getByRole("button", { name: "Review history" }).click();
  await adminPage.getByRole("button", { name: "Restore reply" }).click();
  await expect(adminPage.getByText("The report target was restored.")).toBeVisible();
  const reviewed = (await community(moderator, `${queueURL}&status=reviewed`)).items.find((item) => item.id === report.id);
  assert.deepEqual(reviewed.history.map(({ action }) => action), ["restore", "remove"]);

  await change(author, { action: "reportAccount", handle: `member-${suffix}`, reason: "Spam" });
  const accountReport = (await community(moderator, queueURL)).items[0];
  assert.equal(accountReport.target, "account");
  await change(moderator, { action: "reviewReport", reportId: accountReport.id, decision: "suspend" });
  assert.equal((await member.request.get("/api/community")).status(), 401);
  const credentials = { email: `member-${suffix}@spill.test`, password };
  const signIn = () => member.request.post("/api/auth/sign-in/email", { headers: { origin }, data: credentials });
  assert.equal((await signIn()).status(), 403);
  await change(moderator, { action: "reviewReport", reportId: accountReport.id, decision: "restore" });
  assert.equal((await signIn()).status(), 200);

  await change(member, { action: "bookmark", postId: post.id, enabled: true });
  const { rows: [viewer] } = await testDatabase.query(`SELECT id FROM "user" WHERE email = $1`, [credentials.email]);
  await testDatabase.query(`INSERT INTO spill_post (author_id, content, anonymous)
    SELECT $1, 'New spill ' || seq, false FROM generate_series(1, 29) seq`, [viewer.id]);
  const first = await community(member);
  assert.equal(first.posts.length, 25);
  assert(first.cursors.posts);
  const second = await community(member, `?postBefore=${first.cursors.posts}`);
  assert.equal(new Set([...first.posts, ...second.posts].map(({ id }) => id)).size, 30);
  const older = (await community(member, "?q=Old+searchable")).posts[0];
  assert.equal(older.id, post.id);
  assert.equal(older.author, "anonymous");
  assert.equal((await community(member, "?scope=saved")).posts[0].id, post.id);
  await change(member, { action: "mutedWord", word: "Old searchable", enabled: true });
  assert.equal((await community(member, "?q=Old+searchable")).posts.length, 0);
  assert.deepEqual((await community(member)).mutedWords, ["old searchable"]);
  await change(member, { action: "mutedWord", word: "old searchable", enabled: false });
  assert.equal((await community(member, "?q=Old+searchable")).posts[0].id, post.id);
  await change(author, { action: "notificationPreference", preference: "reactions", enabled: false });
  await change(member, { action: "reaction", postId: post.id, enabled: true });
  assert(!(await community(author)).activity.some((item) => item.type === "like"));

  const issuesPage = await author.newPage();
  await issuesPage.setViewportSize({ width: 390, height: 844 });
  await issuesPage.goto("/issues");
  await issuesPage.getByLabel("Category").selectOption("Infrastructure");
  await issuesPage.getByLabel("Title", { exact: true }).fill("Campus lighting check");
  await issuesPage.getByLabel("Details").fill("The walkway lights need an inspection.");
  await issuesPage.getByLabel("Mark as sensitive").check();
  await issuesPage.getByRole("button", { name: "Submit issue" }).click();
  await expect(issuesPage.getByText("Campus issue submitted for private review.")).toBeVisible();
  await expect(issuesPage.getByRole("heading", { name: "Campus lighting check" })).toBeVisible();
  const unrelated = await (await member.request.get("/api/issues")).json();
  assert.equal(unrelated.items.length, 0);
  assert.equal((await member.request.get("/api/issues?desk=1")).status(), 403);
  const restricted = await (await reviewer.request.get("/api/issues?desk=1")).json();
  assert.equal(restricted.items.length, 0);
  const privileged = await (await moderator.request.get("/api/issues?desk=1")).json();
  const issue = privileged.items[0];
  assert(issue.sensitive);
  assert(!JSON.stringify(issue).includes(`author-${suffix}`));
  const reviewIssue = { action: "review", id: issue.id, expected: "submitted", status: "resolved", note: "Inspection completed." };
  assert.equal((await reviewer.request.post("/api/issues", { headers: { origin }, data: reviewIssue })).status(), 409);
  assert.equal((await moderator.request.post("/api/issues", { headers: { origin }, data: reviewIssue })).status(), 204);
  await issuesPage.reload();
  await expect(issuesPage.getByText("Inspection completed.")).toBeVisible();
  const summary = await (await moderator.request.get("/api/issues?summary=week")).json();
  assert.deepEqual(summary, [{ category: "Infrastructure", total: 1, resolved: 1 }]);
  await change(member, { action: "deleteAccount", password: "wrong" }, 403);
  await change(member, { action: "deleteAccount", password });
  assert.equal((await member.request.get("/api/community")).status(), 401);
  assert((await conversation(author)).replies.some((item) => item.id === reply.id && item.deleted));
  await change(author, { action: "createPost", content: "Limit check", anonymous: true });
  await testDatabase.query(`UPDATE spill_write_limit SET attempts = 20 WHERE action = 'createPost'`);
  await change(author, { action: "createPost", content: "Must be throttled", anonymous: true }, 429);
  console.log("Live verification passed for signup, anonymous visibility, moderation, account lifecycle, pagination, search, preferences, private campus issues, and write limits.");
} finally {
  try {
    await browser?.close();
    if (server && server.exitCode === null) {
      const exited = new Promise((resolve) => server.once("exit", resolve));
      server.kill();
      await exited;
    }
    await testDatabase?.end();
    if (databaseCreated) await admin.query(`DROP DATABASE "${databaseName}" WITH (FORCE)`);
  } finally {
    await admin.end();
    if (messageIds.length) await fetch(`${mail}/messages`, {
      method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ IDs: messageIds }),
    });
  }
}
