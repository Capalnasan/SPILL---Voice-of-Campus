import { randomUUID } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import pg from "pg";

if (!process.env.DATABASE_URL) {
  try {
    process.loadEnvFile(new URL("../.env.local", import.meta.url));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

if (!process.env.DATABASE_URL) {
  throw new Error("Set DATABASE_URL before seeding.");
}

const DEMO_PASSWORD = "Spill-demo-2026!";

const DEMO_USERS = [
  { id: "demo-user-student1", email: "student1@spill.test", handle: "quietcomet" },
  { id: "demo-user-student2", email: "student2@spill.test", handle: "northstar" },
  { id: "demo-user-moderator", email: "moderator@spill.test", handle: "campusmod" },
  { id: "demo-user-keyholder2", email: "keyholder2@spill.test", handle: "ethicschair" },
  { id: "demo-user-keyholder3", email: "keyholder3@spill.test", handle: "studentrep" },
];

const POST_IDS = {
  safetyAnon: "10000000-0000-4000-8000-000000000001",
  teachingAnon: "10000000-0000-4000-8000-000000000002",
  examsPoll: "10000000-0000-4000-8000-000000000003",
  infraAnon: "10000000-0000-4000-8000-000000000004",
  adminPublic: "10000000-0000-4000-8000-000000000005",
  communityPublic: "10000000-0000-4000-8000-000000000006",
};

const REPLY_IDS = {
  r1: "20000000-0000-4000-8000-000000000001",
  r2: "20000000-0000-4000-8000-000000000002",
  r3: "20000000-0000-4000-8000-000000000003",
  r4: "20000000-0000-4000-8000-000000000004",
};

const REPORT_IDS = {
  safetyRevealReady: "30000000-0000-4000-8000-000000000001",
};

const ISSUE_IDS = {
  i1: "40000000-0000-4000-8000-000000000001",
  i2: "40000000-0000-4000-8000-000000000002",
  i3: "40000000-0000-4000-8000-000000000003",
  i4: "40000000-0000-4000-8000-000000000004",
  i5: "40000000-0000-4000-8000-000000000005",
};

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

async function ensureUser(client, userSpec, passwordHash) {
  const { rows: existing } = await client.query(
    `SELECT id FROM "user" WHERE lower(email) = lower($1) OR lower(name) = lower($2) LIMIT 1`,
    [userSpec.email, userSpec.handle],
  );

  let userId = existing[0]?.id;
  if (!userId) {
    userId = userSpec.id;
    await client.query(
      `INSERT INTO "user" (id, name, email, "emailVerified", "createdAt", "updatedAt")
       VALUES ($1, $2, $3, true, now(), now())
       ON CONFLICT (id) DO NOTHING`,
      [userId, userSpec.handle, userSpec.email],
    );
  }

  const { rowCount: hasCredential } = await client.query(
    `SELECT 1 FROM "account" WHERE "userId" = $1 AND "providerId" = 'credential' LIMIT 1`,
    [userId],
  );
  if (!hasCredential) {
    await client.query(
      `INSERT INTO "account" (id, "accountId", "providerId", "userId", password, "createdAt", "updatedAt")
       VALUES ($1, $2, 'credential', $2, $3, now(), now())`,
      [randomUUID(), userId, passwordHash],
    );
  }

  return userId;
}

const client = await pool.connect();
try {
  await client.query("BEGIN");
  const passwordHash = await hashPassword(DEMO_PASSWORD);
  const ids = {};
  for (const userSpec of DEMO_USERS) {
    ids[userSpec.handle] = await ensureUser(client, userSpec, passwordHash);
  }

  const posts = [
    {
      id: POST_IDS.safetyAnon,
      authorId: ids.quietcomet,
      content: "Several students received repeated late-night threats in the dorm group chat after reporting locked emergency exits near Complex 1C.",
      anonymous: true,
      note: "Safety escalation",
      pollOptions: null,
      category: "safety",
      hoursAgo: 2,
    },
    {
      id: POST_IDS.teachingAnon,
      authorId: ids.quietcomet,
      content: "During Tuesday's Operating Systems lab in AS204, two workstations still lack the kernel build tools needed for the graded assignment.",
      anonymous: true,
      note: null,
      pollOptions: null,
      category: "teaching_quality",
      hoursAgo: 6,
    },
    {
      id: POST_IDS.examsPoll,
      authorId: ids.northstar,
      content: "For Software Architecture this semester, which continuous evaluation format works best for keeping workload balanced before finals?",
      anonymous: false,
      note: null,
      pollOptions: ["Keep weekly quizzes", "Two midterms + final", "Lab-weighted grading"],
      category: "exams_and_grading",
      hoursAgo: 10,
    },
    {
      id: POST_IDS.infraAnon,
      authorId: ids.northstar,
      content: "The hallway motion lights on the 3rd floor of Building B stay off after 19:30, making the stairwell dark between evening seminars.",
      anonymous: true,
      note: "Building B third floor",
      pollOptions: null,
      category: "infrastructure",
      hoursAgo: 18,
    },
    {
      id: POST_IDS.adminPublic,
      authorId: ids.quietcomet,
      content: "Student secretariat queue tickets now show live estimated wait times on the portal, which cut my scholarship certificate pickup to 10 minutes.",
      anonymous: false,
      note: null,
      pollOptions: null,
      category: "administration",
      hoursAgo: 28,
    },
    {
      id: POST_IDS.communityPublic,
      authorId: ids.northstar,
      content: "Open study tables are set up on the Electro library mezzanine this week with extra power strips and quiet collaboration zones.",
      anonymous: false,
      note: null,
      pollOptions: null,
      category: "community",
      hoursAgo: 40,
    },
  ];

  for (const post of posts) {
    await client.query(
      `INSERT INTO spill_post (id, author_id, content, anonymous, content_note, poll_options, category, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, now() - ($8 || ' hours')::interval)
       ON CONFLICT (id) DO NOTHING`,
      [post.id, post.authorId, post.content, post.anonymous, post.note, post.pollOptions, post.category, String(post.hoursAgo)],
    );
  }

  const replies = [
    {
      id: REPLY_IDS.r1,
      postId: POST_IDS.teachingAnon,
      authorId: ids.northstar,
      parentId: null,
      content: "Row 3 machines 14 and 15 also had read-only /tmp permissions on Tuesday afternoon.",
      hoursAgo: 5,
    },
    {
      id: REPLY_IDS.r2,
      postId: POST_IDS.teachingAnon,
      authorId: ids.quietcomet,
      parentId: REPLY_IDS.r1,
      content: "Confirmed, lab assistant logged a ticket for both rows so Friday groups aren't blocked.",
      hoursAgo: 4,
    },
    {
      id: REPLY_IDS.r3,
      postId: POST_IDS.examsPoll,
      authorId: ids.quietcomet,
      parentId: null,
      content: "Lab-weighted grading reflects actual weekly effort much better than a single high-stakes exam.",
      hoursAgo: 9,
    },
    {
      id: REPLY_IDS.r4,
      postId: POST_IDS.infraAnon,
      authorId: ids.quietcomet,
      parentId: null,
      content: "Same thing near the west elevator landing—submitted a facilities note as well.",
      hoursAgo: 15,
    },
  ];

  for (const reply of replies) {
    await client.query(
      `INSERT INTO spill_reply (id, post_id, author_id, parent_id, content, created_at)
       VALUES ($1, $2, $3, $4, $5, now() - ($6 || ' hours')::interval)
       ON CONFLICT (id) DO NOTHING`,
      [reply.id, reply.postId, reply.authorId, reply.parentId, reply.content, String(reply.hoursAgo)],
    );
  }

  await client.query(
    `INSERT INTO spill_post_reaction (user_id, post_id) VALUES
       ($1, $3), ($2, $4), ($1, $4), ($2, $5), ($1, $6)
     ON CONFLICT DO NOTHING`,
    [ids.quietcomet, ids.northstar, POST_IDS.infraAnon, POST_IDS.examsPoll, POST_IDS.adminPublic, POST_IDS.communityPublic],
  );

  await client.query(
    `INSERT INTO spill_reply_reaction (user_id, reply_id) VALUES
       ($1, $3), ($2, $4)
     ON CONFLICT DO NOTHING`,
    [ids.quietcomet, ids.northstar, REPLY_IDS.r1, REPLY_IDS.r3],
  );

  await client.query(
    `INSERT INTO spill_vote (user_id, post_id, option_index) VALUES
       ($1, $3, 2), ($2, $3, 2), ($4, $3, 0)
     ON CONFLICT DO NOTHING`,
    [ids.quietcomet, ids.northstar, POST_IDS.examsPoll, ids.studentrep],
  );

  await client.query(
    `INSERT INTO spill_report (id, post_id, reporter_id, reason, status)
     VALUES ($1, $2, $3, 'Targeted harassment', 'open')
     ON CONFLICT DO NOTHING`,
    [REPORT_IDS.safetyRevealReady, POST_IDS.safetyAnon, ids.northstar],
  );

  const issues = [
    {
      id: ISSUE_IDS.i1,
      reporterId: ids.quietcomet,
      category: "Infrastructure",
      title: "Building B 3rd-floor stairwell lighting timer",
      details: "Corridor and stairwell lights near room B308 switch off before evening classes end at 20:00.",
      sensitive: false,
      status: "resolved",
      daysAgo: 1,
      updateStatus: "resolved",
      updateNote: "Extended corridor lighting schedule to 22:00 and replaced two motion sensors.",
    },
    {
      id: ISSUE_IDS.i2,
      reporterId: ids.northstar,
      category: "Teaching quality",
      title: "Lab AS204 workstation toolchain image",
      details: "Workstations 12-15 in AS204 are missing the C compiler and debugging packages required for Operating Systems labs.",
      sensitive: false,
      status: "resolved",
      daysAgo: 2,
      updateStatus: "resolved",
      updateNote: "Re-imaged AS204 workstations with the updated lab toolchain.",
    },
    {
      id: ISSUE_IDS.i3,
      reporterId: ids.quietcomet,
      category: "Exams and grading",
      title: "Publish midterm rubric breakdown earlier",
      details: "Students in 3rd-year courses requested grading rubric weights at least 10 days before the midterm window.",
      sensitive: false,
      status: "in_review",
      daysAgo: 3,
      updateStatus: "in_review",
      updateNote: "Department teaching board reviewing standard 10-day rubric notice.",
    },
    {
      id: ISSUE_IDS.i4,
      reporterId: ids.northstar,
      category: "Administration",
      title: "Transcript stamp hours during exam session",
      details: "Extending secretariat counter hours by 1 hour on Thursdays would help students with overlapping lab schedules.",
      sensitive: false,
      status: "resolved",
      daysAgo: 8,
      updateStatus: "resolved",
      updateNote: "Added Thursday 16:00-17:30 extended desk hours during exam period.",
    },
    {
      id: ISSUE_IDS.i5,
      reporterId: ids.quietcomet,
      category: "Safety",
      title: "Complex 1C east exit door latch inspection",
      details: "The east stairwell exit latch sticks intermittently and needs urgent maintenance check.",
      sensitive: true,
      status: "in_review",
      daysAgo: 9,
      updateStatus: "in_review",
      updateNote: "Campus security and maintenance dispatched for lock assembly replacement.",
    },
  ];

  for (const issue of issues) {
    await client.query(
      `INSERT INTO spill_campus_issue (id, reporter_id, category, title, details, sensitive, status, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, now() - ($8 || ' days')::interval, now() - ($9 || ' hours')::interval)
       ON CONFLICT (id) DO NOTHING`,
      [
        issue.id,
        issue.reporterId,
        issue.category,
        issue.title,
        issue.details,
        issue.sensitive,
        issue.status,
        String(issue.daysAgo),
        String(Math.max(1, issue.daysAgo * 24 - 4)),
      ],
    );

    await client.query(
      `INSERT INTO spill_campus_issue_update (issue_id, moderator_id, status, note, created_at)
       SELECT $1, $2, $3, $4, (SELECT created_at + interval '4 hours' FROM spill_campus_issue WHERE id = $1)
       WHERE NOT EXISTS (SELECT 1 FROM spill_campus_issue_update WHERE issue_id = $1)`,
      [issue.id, ids.campusmod, issue.updateStatus, issue.updateNote],
    );
  }

  await client.query("COMMIT");
  console.log("Spill demo seed complete.");
} catch (error) {
  await client.query("ROLLBACK");
  throw error;
} finally {
  client.release();
  await pool.end();
}
