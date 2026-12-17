import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";
import { createPool } from "mysql2/promise";
import sharp from "sharp";
import { chromium, expect } from "@playwright/test";

const webDirectory = fileURLToPath(new URL("../", import.meta.url));
try { process.loadEnvFile(new URL("../.env.local", import.meta.url)); } catch (error) {
  if (error.code !== "ENOENT") throw error;
}
const adminUrl = process.env.DATABASE_URL ?? "postgresql://spill:spill-local@127.0.0.1:55432/spill";
const adminAddress = new URL(adminUrl);
assert(["postgres:", "postgresql:", "mysql:"].includes(adminAddress.protocol)
  && ["127.0.0.1", "localhost"].includes(adminAddress.hostname), "Live tests require a local database.");
const maria = adminAddress.protocol === "mysql:";
const suffix = randomBytes(5).toString("hex");
const databaseName = `spill_test_${suffix}`;
const testUrl = new URL(adminUrl);
testUrl.pathname = `/${databaseName}`;
function openTestPool(connectionString) {
  if (!maria) return new pg.Pool({ connectionString });
  const pool = createPool(connectionString);
  return {
    query: async (sql, values) => ({ rows: (await pool.query(sql, values))[0] }),
    end: () => pool.end(),
  };
}
const admin = openTestPool(adminUrl);
const databaseIdentifier = maria ? `\`${databaseName}\`` : `"${databaseName}"`;
const port = Number(process.env.SPILL_TEST_PORT ?? 3199);
assert(Number.isInteger(port) && port > 0 && port <= 65535, "Invalid local test port.");
const origin = `http://127.0.0.1:${port}`;
const mail = "http://127.0.0.1:8025/api/v1";
const password = "Spill-local-browser-test-2026!";
const moderatorEmail = `moderator-${suffix}@spill.test`;
const reviewerEmail = `reviewer-${suffix}@spill.test`;
const keyholder3Email = `keyholder3-${suffix}@spill.test`;
const plainModEmail = `plainmod-${suffix}@spill.test`;
const messageIds = [];
const env = { ...process.env, SPILL_MODE: "live", SPILL_MAILPIT: "1", DATABASE_URL: testUrl.href,
  BETTER_AUTH_URL: origin, BETTER_AUTH_SECRET: randomBytes(32).toString("base64url"),
  SPILL_MODERATOR_EMAILS: `${moderatorEmail},${reviewerEmail},${plainModEmail}`,
  SPILL_SENSITIVE_REVIEWER_EMAILS: moderatorEmail,
  SPILL_REVEAL_APPROVER_EMAILS: `${moderatorEmail},${reviewerEmail},${keyholder3Email}`,
  SPILL_ALLOWED_EMAIL_DOMAINS: "",
  SPILL_OLLAMA_PORT: "11434", SPILL_OLLAMA_TEXT_MODEL: "test-text", SPILL_OLLAMA_VISION_MODEL: "test-vision" };
delete env.VERCEL_ENV;
delete env.RESEND_API_KEY;
delete env.SPILL_EMAIL_FROM;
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
  await admin.query(`CREATE DATABASE ${databaseIdentifier}`);
  databaseCreated = true;
  const child = node(["scripts/migrate.mjs"]);
  const code = await new Promise((resolve, reject) => { child.once("exit", resolve); child.once("error", reject); });
  assert.equal(code, 0, "Disposable database migration failed.");
  const require = createRequire(import.meta.url);
  server = node(["--import", new URL("./mock-publication-provider.mjs", import.meta.url).href,
    require.resolve("next/dist/bin/next"), "start", "--hostname", "127.0.0.1", "--port", String(port)]);
  await until(() => fetch(`${origin}/api/auth/ok`).then((response) => response.ok).catch(() => false), "the live app");
  const healthResponse = await fetch(`${origin}/api/health`);
  assert.equal(healthResponse.status, 200);
  assert.deepEqual(await healthResponse.json(), { status: "ok", mode: "live", database: "ok" });
  assert.equal((await fetch(`${origin}/api/community`)).status, 401);
  browser = await chromium.launch();
  const author = await register("author");
  const member = await register("member");
  const moderator = await register("moderator", moderatorEmail);
  const reviewer = await register("reviewer", reviewerEmail);
  const keyholder3 = await register("keyholder3", keyholder3Email);
  const plainMod = await register("plainmod", plainModEmail);
  testDatabase = openTestPool(testUrl.href);

  const blockedDraft = "The boy from room 406 is cute.";
  const vagueDraft = "The teacher is very rude and unpolite with the students.";
  const moderated = (content) => change(author, { action: "createPost", content, anonymous: true }, 422);
  assert.equal((await moderated(blockedDraft)).error.decision, "block");
  assert.equal((await moderated(vagueDraft)).error.decision, "rewrite");
  const privateReviewErr = (await moderated("I need private help reporting a serious threat.")).error;
  assert.equal(privateReviewErr.decision, "private_review");
  assert.equal(privateReviewErr.category, "safety");
  const urgentErr = (await moderated("Urgent threat check")).error;
  assert.equal(urgentErr.decision, "block");
  assert.equal(urgentErr.urgency, "urgent");
  assert.equal(urgentErr.category, "safety");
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

  await change(author, {
    action: "createPost",
    content: "Temporary photo spill for bulk report check",
    anonymous: true,
    image: `data:image/png;base64,${photo.toString("base64")}`,
  });
  const tempPost = (await community(author)).posts[0];
  assert.equal(tempPost.content, "Temporary photo spill for bulk report check");
  await change(member, { action: "report", postId: tempPost.id, reason: "Targeted harassment" });
  await change(reviewer, { action: "report", postId: tempPost.id, reason: "Spam" });
  const tempReports = (await community(moderator, queueURL)).items.filter((item) => item.postId === tempPost.id);
  assert.equal(tempReports.length, 2);
  await change(moderator, { action: "reviewReport", reportId: tempReports[0].id, decision: "remove" });
  assert.equal((await community(moderator, queueURL)).items.some((item) => item.postId === tempPost.id), false);
  const resolvedTempReports = (await community(moderator, `${queueURL}&status=reviewed`)).items.filter(
    (item) => item.postId === tempPost.id && item.status === "resolved",
  );
  assert.equal(resolvedTempReports.length, 2);
  assert.equal((await moderator.request.get(`/api/media/${tempPost.id}`)).status(), 200);
  assert.equal((await keyholder3.request.get(`/api/media/${tempPost.id}`)).status(), 200);
  assert.equal((await member.request.get(`/api/media/${tempPost.id}`)).status(), 404);
  assert((await community(author)).activity.some((item) => item.type === "safety" && item.actor === "Spill Safety"));

  await change(member, { action: "report", postId: post.id, reason: "Targeted harassment" });
  const anonPostReport = (await community(moderator, queueURL)).items.find((item) => item.target === "spill" && item.anonymousPost);
  assert(anonPostReport);
  assert.equal(anonPostReport.reveal, null);
  const revealPost = async (context, data, status = 204) => {
    const res = await context.request.post("/api/reveal", { headers: { origin }, data });
    assert.equal(res.status(), status, await res.text());
  };
  await revealPost(member, { action: "request", reportId: anonPostReport.id, reason: "Unauthorized attempt" }, 403);
  await revealPost(plainMod, { action: "request", reportId: anonPostReport.id, reason: "Non-keyholder moderator attempt" }, 403);
  await revealPost(moderator, { action: "request", reportId: anonPostReport.id, reason: "Credible safety threat requiring three-key review." });
  assert((await community(reviewer)).activity.some((item) => item.type === "safety" && item.href === "/admin?tab=reveals"));
  assert((await community(keyholder3)).activity.some((item) => item.type === "safety" && item.href === "/admin?tab=reveals"));
  assert.equal((await community(plainMod, queueURL)).items.find((item) => item.id === anonPostReport.id).reveal, null);
  const step1 = (await community(moderator, queueURL)).items.find((item) => item.id === anonPostReport.id).reveal;
  assert.equal(step1.status, "pending");
  assert.equal(step1.approvalsCount, 1);
  assert.equal(step1.revealedIdentity, null);
  assert.equal((await plainMod.request.get("/api/community?moderation=1&status=reveals")).status(), 403);
  const revealsQueue = await community(keyholder3, `${queueURL}&status=reveals`);
  assert(revealsQueue.pendingRevealCount >= 1);
  assert(revealsQueue.items.some((item) => item.id === anonPostReport.id));
  const keyholderQueue = await community(keyholder3, queueURL);
  assert(keyholderQueue.items.some((item) => item.id === anonPostReport.id));
  assert(keyholderQueue.items.every((item) => item.target === "spill" && item.anonymousPost));
  await change(keyholder3, { action: "reviewReport", reportId: anonPostReport.id, decision: "dismiss" }, 403);
  assert.equal((await keyholder3.request.get("/api/issues?desk=1")).status(), 403);
  await revealPost(reviewer, { action: "decide", requestId: step1.id, decision: "reject", note: "" }, 400);
  await revealPost(reviewer, { action: "decide", requestId: step1.id, decision: "reject", note: "too short" }, 400);
  await revealPost(moderator, { action: "decide", requestId: step1.id, decision: "approve" }, 409);
  await revealPost(reviewer, { action: "decide", requestId: step1.id, decision: "reject", note: "Need clearer safety threat details first." });
  const rejectedStep = (await community(moderator, queueURL)).items.find((item) => item.id === anonPostReport.id).reveal;
  assert.equal(rejectedStep.status, "rejected");
  await revealPost(moderator, { action: "request", reportId: anonPostReport.id, reason: "Updated request with corroborated safety threat details." });
  const activeStep1 = (await community(moderator, queueURL)).items.find((item) => item.id === anonPostReport.id).reveal;
  assert.equal(activeStep1.status, "pending");
  assert.equal(activeStep1.approvalsCount, 1);
  assert.equal(activeStep1.previousAttempts.length, 1);
  assert.equal(activeStep1.previousAttempts[0].status, "rejected");
  await revealPost(reviewer, { action: "decide", requestId: activeStep1.id, decision: "approve", note: "Keyholder 2 concurs" });
  const step2 = (await community(reviewer, queueURL)).items.find((item) => item.id === anonPostReport.id).reveal;
  assert.equal(step2.status, "pending");
  assert.equal(step2.approvalsCount, 2);
  assert.equal(step2.revealedIdentity, null);
  await revealPost(keyholder3, { action: "decide", requestId: activeStep1.id, decision: "approve", note: "Keyholder 3 concurs" });
  const step3 = (await community(moderator, queueURL)).items.find((item) => item.id === anonPostReport.id).reveal;
  assert.equal(step3.status, "approved");
  assert.equal(step3.approvalsCount, 3);
  assert.equal(step3.revealedIdentity, null);
  assert.deepEqual(step3.audit.map(({ event }) => event), ["requested", "approved", "approved", "approved", "revealed"]);
  const viewRes = await moderator.request.post("/api/reveal", {
    headers: { origin },
    data: { action: "view", requestId: activeStep1.id },
  });
  assert.equal(viewRes.status(), 200, await viewRes.text());
  assert.deepEqual(await viewRes.json(), {
    revealedIdentity: { handle: `author-${suffix}`, email: `author-${suffix}@spill.test` },
  });
  const step4 = (await community(moderator, queueURL)).items.find((item) => item.id === anonPostReport.id).reveal;
  assert.deepEqual(step4.audit.map(({ event }) => event), ["requested", "approved", "approved", "approved", "revealed", "viewed"]);
  assert.equal((await community(plainMod, queueURL)).items.find((item) => item.id === anonPostReport.id).reveal, null);

  async function postAuthWithRetry(context, url, data) {
    let response = await context.request.post(url, { headers: { origin }, data });
    if (response.status() === 429) {
      const seconds = Number(response.headers()["x-retry-after"] ?? response.headers()["retry-after"]) || 10;
      await delay(Math.min(seconds + 1, 60) * 1000);
      response = await context.request.post(url, { headers: { origin }, data });
    }
    return response;
  }

  await change(moderator, { action: "reviewReport", reportId: anonPostReport.id, decision: "suspend", note: "Repeated threats" });
  assert.equal((await author.request.get("/api/community")).status(), 401);
  const authorCredentials = { email: `author-${suffix}@spill.test`, password };
  const authorSignIn = () => postAuthWithRetry(author, "/api/auth/sign-in/email", authorCredentials);
  assert.equal((await authorSignIn()).status(), 403);
  await change(moderator, { action: "reviewReport", reportId: anonPostReport.id, decision: "restore", restoreTarget: "account" });
  assert.equal((await authorSignIn()).status(), 200);

  await change(author, { action: "reportAccount", handle: `member-${suffix}`, reason: "Spam" });
  const accountReport = (await community(moderator, queueURL)).items[0];
  assert.equal(accountReport.target, "account");
  await change(moderator, { action: "reviewReport", reportId: accountReport.id, decision: "suspend" });
  assert.equal((await member.request.get("/api/community")).status(), 401);
  const credentials = { email: `member-${suffix}@spill.test`, password };
  const signIn = () => postAuthWithRetry(member, "/api/auth/sign-in/email", credentials);
  assert.equal((await signIn()).status(), 403);
  await change(moderator, { action: "reviewReport", reportId: accountReport.id, decision: "restore" });
  assert.equal((await signIn()).status(), 200);

  await change(member, { action: "bookmark", postId: post.id, enabled: true });
  const { rows: [viewer] } = await testDatabase.query(
    maria ? "SELECT id FROM \`user\` WHERE email = ?" : 'SELECT id FROM "user" WHERE email = $1', [credentials.email],
  );
  if (maria) {
    await testDatabase.query("INSERT INTO spill_post (author_id, content, anonymous) VALUES ?",
      [Array.from({ length: 29 }, (_, index) => [viewer.id, `New spill ${index + 1}`, false])]);
  } else {
    await testDatabase.query(`INSERT INTO spill_post (author_id, content, anonymous)
      SELECT $1, 'New spill ' || seq, false FROM generate_series(1, 29) seq`, [viewer.id]);
  }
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

  await change(author, { action: "createPost", content: "Spill that receives a moderator warning", anonymous: true });
  const warnPost = (await community(author)).posts[0];
  assert.equal(warnPost.content, "Spill that receives a moderator warning");
  await change(member, { action: "report", postId: warnPost.id, reason: "Personal information" });
  const warnReport = (await community(moderator, queueURL)).items.find((item) => item.postId === warnPost.id);
  assert(warnReport);
  await change(moderator, { action: "reviewReport", reportId: warnReport.id, decision: "warn", note: "" }, 400);
  const warningNote = "Please remove identifying campus room details.";
  await change(moderator, { action: "reviewReport", reportId: warnReport.id, decision: "warn", note: warningNote });
  const warnReviewed = (await community(moderator, `${queueURL}&status=reviewed`)).items.find((item) => item.id === warnReport.id);
  assert(warnReviewed);
  assert.equal(warnReviewed.status, "resolved");
  assert.equal(warnReviewed.history[0].action, "warn");
  assert.equal(warnReviewed.history[0].note, warningNote);
  assert((await community(author)).activity.some((item) =>
    item.type === "safety"
    && item.actor === "Spill Safety"
    && `${item.text} ${item.preview}`.includes("Moderator warning:")
    && `${item.text} ${item.preview}`.includes(warningNote),
  ));
  await change(author, { action: "deletePost", postId: warnPost.id });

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
  assert.equal((await author.request.post("/api/issues", {
    headers: { origin },
    data: { action: "submit", category: "Teaching quality", title: "Lab microphone", details: "Room B102 mic cuts out mid-lecture.", sensitive: false },
  })).status(), 204);
  const publicIssue = (await (await reviewer.request.get("/api/issues?desk=1")).json()).items[0];
  assert.equal(publicIssue.title, "Lab microphone");
  assert.equal((await reviewer.request.post("/api/issues", {
    headers: { origin },
    data: { action: "review", id: publicIssue.id, expected: "submitted", status: "resolved", note: "Replaced wireless receiver." },
  })).status(), 204);
  const weeklyReport = await (await moderator.request.get("/api/issues?report=week")).json();
  assert.equal(weeklyReport.audience, "Quality Committee");
  assert.equal(weeklyReport.totals.total, 2);
  assert.equal(weeklyReport.anonymousExamples.length, 1);
  assert.equal(weeklyReport.anonymousExamples[0].title, "Lab microphone");
  assert(!JSON.stringify(weeklyReport).includes(`author-${suffix}`));
  const reviewerWeekly = await (await reviewer.request.get("/api/issues?report=week")).json();
  assert.equal(reviewerWeekly.totals.total, 1);
  const monthlyReport = await (await moderator.request.get("/api/issues?report=month")).json();
  assert.equal(monthlyReport.audience, "Administrative Bureau");
  assert(monthlyReport.weeklyTrend.length >= 1);
  assert.equal(monthlyReport.possibleImprovements[0].note, "Replaced wireless receiver.");
  assert.equal((await member.request.get("/api/issues?report=week")).status(), 403);
  const communityReportRes = await member.request.get("/api/issues?communityReport=week");
  assert.equal(communityReportRes.status(), 200);
  const communityWeekly = await communityReportRes.json();
  assert.equal(communityWeekly.totals.total, 1);
  await change(member, { action: "deleteAccount", password: "wrong" }, 403);
  await change(member, { action: "deleteAccount", password });
  assert.equal((await member.request.get("/api/community")).status(), 401);
  assert((await conversation(author)).replies.some((item) => item.id === reply.id && item.deleted));
  await change(author, { action: "createPost", content: "The corridor light outside room 406 is out.", anonymous: true });
  const categorizedFeed = await community(author, "?category=infrastructure");
  assert.equal(categorizedFeed.posts.length, 1);
  assert.equal(categorizedFeed.posts[0].topic, "infrastructure");
  assert(categorizedFeed.topics.some((item) => item.category === "infrastructure" && item.count >= 1));
  await change(author, { action: "createPost", content: "Library study hours poll", anonymous: true, pollOptions: ["Morning", "Evening"] });
  const pollPost = (await community(reviewer, "?q=Library+study+hours+poll")).posts[0];
  assert.deepEqual(pollPost.poll.options.map((option) => option.label), ["Morning", "Evening"]);
  await change(reviewer, { action: "vote", postId: pollPost.id, option: 1 });
  await change(reviewer, { action: "vote", postId: pollPost.id, option: 0 });
  const poll = (await community(reviewer, "?q=Library+study+hours+poll")).posts[0].poll;
  assert.equal(poll.selectedOption, 1);
  assert.equal(poll.votes, 1);
  assert.deepEqual(poll.options.map((option) => option.votes), [0, 1]);
  await change(author, { action: "createPost", content: "Limit check", anonymous: true });
  await testDatabase.query(`UPDATE spill_write_limit SET attempts = 20 WHERE action = 'createPost'`);
  await change(author, { action: "createPost", content: "Must be throttled", anonymous: true }, 429);
  await change(author, { action: "deleteAccount", password });
  assert.equal((await author.request.get("/api/community")).status(), 401);
  assert.equal((await community(moderator, "?q=Old+searchable")).posts.some((item) => item.id === post.id), false);
  const sealedViewRes = await moderator.request.post("/api/reveal", {
    headers: { origin },
    data: { action: "view", requestId: activeStep1.id },
  });
  assert.equal(sealedViewRes.status(), 200, await sealedViewRes.text());
  assert.deepEqual(await sealedViewRes.json(), {
    revealedIdentity: { handle: `author-${suffix}`, email: `author-${suffix}@spill.test` },
  });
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
    if (databaseCreated) await admin.query(`DROP DATABASE ${databaseIdentifier}${maria ? "" : " WITH (FORCE)"}`);
  } finally {
    await admin.end();
    if (messageIds.length) await fetch(`${mail}/messages`, {
      method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ IDs: messageIds }),
    });
  }
}
