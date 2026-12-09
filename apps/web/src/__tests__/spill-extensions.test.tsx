import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PublicationFeedback } from "@/components/ui/publication-feedback";
import { ModerationView } from "@/features/admin/moderation-view";
import { formatCampusIssueReportMarkdown, type CampusIssueReport } from "@/lib/campus-issues";
import { isPostCategory, postCategoryToIssueCategory, postCategoryToTopic } from "@/lib/post-topics";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("post topic mappings", () => {
  it("maps AI categories to display topics and campus issue categories", () => {
    expect(isPostCategory("infrastructure")).toBe(true);
    expect(isPostCategory("unknown")).toBe(false);
    expect(postCategoryToTopic("teaching_quality")).toBe("teaching quality");
    expect(postCategoryToTopic("exams_and_grading")).toBe("exams & grading");
    expect(postCategoryToTopic("community")).toBe("campus life");
    expect(postCategoryToTopic(null)).toBe("campus life");
    expect(postCategoryToIssueCategory("safety")).toBe("Safety");
    expect(postCategoryToIssueCategory("community")).toBeUndefined();
  });
});

describe("campus issue Markdown reports", () => {
  const baseReport: CampusIssueReport = {
    period: "week",
    audience: "Quality Committee",
    generatedAt: "2026-12-09T18:00:00.000Z",
    totals: { total: 4, resolved: 2, open: 2, resolutionRate: 50 },
    byCategory: [
      { category: "Infrastructure", total: 3, resolved: 1, open: 2, previousTotal: 1, delta: 2 },
      { category: "Teaching quality", total: 1, resolved: 1, open: 0, previousTotal: 1, delta: 0 },
      { category: "Exams and grading", total: 0, resolved: 0, open: 0, previousTotal: 0, delta: 0 },
      { category: "Administration", total: 0, resolved: 0, open: 0, previousTotal: 0, delta: 0 },
      { category: "Safety", total: 0, resolved: 0, open: 0, previousTotal: 0, delta: 0 },
      { category: "Communication", total: 0, resolved: 0, open: 0, previousTotal: 0, delta: 0 },
    ],
    frequentProblems: [{ category: "Infrastructure", total: 3, resolved: 1, open: 2, previousTotal: 1, delta: 2 }],
    anonymousExamples: [
      { category: "Infrastructure", title: "Corridor lighting", excerpt: "Lights out on the third floor.", status: "in_review" },
    ],
    emergingConcerns: [{ category: "Infrastructure", total: 3, resolved: 1, open: 2, previousTotal: 1, delta: 2 }],
    weeklyTrend: [{ weekStart: "2026-12-07", total: 4, resolved: 2 }],
    possibleImprovements: [
      { category: "Teaching quality", title: "Lab mic", status: "resolved", note: "Replaced wireless receiver." },
    ],
  };

  it("formats weekly reports for Quality Committee without personal identifiers", () => {
    const md = formatCampusIssueReportMarkdown(baseReport);
    expect(md).toContain("Weekly Campus Issue Report");
    expect(md).toContain("Quality Committee");
    expect(md).toContain("## Most Frequent Problems");
    expect(md).toContain("## Anonymous Examples");
    expect(md).toContain("## Emerging Concerns");
    expect(md).toContain("Corridor lighting");
    expect(md).not.toContain("reporter_id");
  });

  it("formats monthly reports for Administrative Bureau", () => {
    const md = formatCampusIssueReportMarkdown({
      ...baseReport,
      period: "month",
      audience: "Administrative Bureau",
    });
    expect(md).toContain("Monthly Campus Issue Report");
    expect(md).toContain("Administrative Bureau");
    expect(md).toContain("## Category Trends vs. Previous Period");
    expect(md).toContain("## 4-Week Trend");
    expect(md).toContain("## Possible Improvements");
    expect(md).toContain("Replaced wireless receiver.");
  });

  it("escapes HTML tags and Markdown links in exported campus issue reports", () => {
    const md = formatCampusIssueReportMarkdown({
      ...baseReport,
      anonymousExamples: [
        {
          category: "Infrastructure",
          title: "<script>alert(1)</script> Hallway",
          excerpt: "See [click here](https://evil.example) for details.",
          status: "in_review",
        },
      ],
    });
    expect(md).not.toContain("<script>");
    expect(md).not.toContain("[click here](https://evil.example)");
    expect(md).toContain("Hallway");
  });
});

describe("PublicationFeedback", () => {
  it("shows urgent safety guidance without inventing phone numbers and links private review with category", () => {
    const onRewrite = vi.fn();
    render(
      <>
        <PublicationFeedback
          error={{
            ok: false,
            message: "Direct threats cannot be posted.",
            decision: "block",
            urgency: "urgent",
            category: "safety",
          }}
        />
        <PublicationFeedback
          error={{
            ok: false,
            message: "Submit this privately.",
            decision: "private_review",
            urgency: "normal",
            category: "safety",
          }}
        />
        <PublicationFeedback
          error={{
            ok: false,
            message: "Add concrete details.",
            decision: "rewrite",
            suggestedRewrite: "During Tuesday's lab, instructions changed mid-session.",
          }}
          onRewrite={onRewrite}
        />
      </>,
    );

    expect(screen.getByText(/contact campus security or local emergency services/i)).toBeDefined();
    const link = screen.getByRole("link", { name: "Open private Campus issues" });
    expect(link.getAttribute("href")).toBe("/issues?sensitive=1&category=Safety");
    fireEvent.click(screen.getByRole("button", { name: "Use suggested rewrite" }));
    expect(onRewrite).toHaveBeenCalledWith("During Tuesday's lab, instructions changed mid-session.");
  });
});

describe("ModerationView three-key reveal panel", () => {
  function mockQueueFetch(reveal: unknown) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            items: [
              {
                id: "11111111-1111-4111-8111-111111111111",
                reason: "Targeted harassment",
                content: "Reported anonymous spill",
                author: "Anonymous",
                reportedBy: "Community member",
                age: "2m ago",
                severity: "medium",
                context: "Review this report against the community rules.",
                status: "open",
                target: "spill",
                anonymousPost: true,
                reveal,
              },
            ],
            nextCursor: null,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      ),
    );
  }

  it("hides reveal controls when canReveal is false", async () => {
    mockQueueFetch(null);
    render(<ModerationView live canReveal={false} />);
    await waitFor(() => expect(screen.getAllByText("Reported anonymous spill").length).toBeGreaterThan(0));
    expect(screen.queryByRole("heading", { name: "Three-key identity reveal" })).toBeNull();
  });

  it("renders request form when canReveal is true and no reveal request exists", async () => {
    mockQueueFetch(null);
    render(<ModerationView live canReveal />);
    await waitFor(() => expect(screen.getByRole("heading", { name: "Three-key identity reveal" })).toBeDefined());
    expect(screen.getByRole("button", { name: "Request identity reveal" })).toBeDefined();
  });

  it("renders pending 1 of 3 progress and decision controls", async () => {
    mockQueueFetch({
      id: "22222222-2222-4222-8222-222222222222",
      status: "pending",
      reason: "Credible safety escalation requiring keyholder review.",
      approvalsCount: 1,
      requiredApprovals: 3,
      viewerDecision: null,
      createdAt: "2026-12-09T18:00:00.000Z",
      resolvedAt: null,
      revealedIdentity: null,
      audit: [
        { event: "requested", actor: "keyholder1", detail: "Credible safety escalation", date: "2026-12-09T18:00:00.000Z" },
      ],
    });
    render(<ModerationView live canReveal />);
    await waitFor(() => expect(screen.getByText("1 of 3 approvals")).toBeDefined());
    expect(screen.getByRole("button", { name: "Approve reveal" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Reject reveal" })).toBeDefined();
  });

  it("renders revealed identity and audit trail when approved by 3 keyholders", async () => {
    mockQueueFetch({
      id: "22222222-2222-4222-8222-222222222222",
      status: "approved",
      reason: "Credible safety escalation requiring keyholder review.",
      approvalsCount: 3,
      requiredApprovals: 3,
      viewerDecision: "approve",
      createdAt: "2026-12-09T18:00:00.000Z",
      resolvedAt: "2026-12-09T18:10:00.000Z",
      revealedIdentity: { handle: "student_42", email: "student42@spill.test" },
      audit: [
        { event: "requested", actor: "keyholder1", detail: "Credible safety escalation", date: "2026-12-09T18:00:00.000Z" },
        { event: "revealed", actor: "keyholder3", detail: "Three independent approvals recorded.", date: "2026-12-09T18:10:00.000Z" },
      ],
    });
    render(<ModerationView live canReveal />);
    await waitFor(() => expect(screen.getByText("Authorized identity reveal (3 of 3 approvals)")).toBeDefined());
    expect(screen.getByText("@student_42")).toBeDefined();
    expect(screen.getByText("student42@spill.test")).toBeDefined();
  });

  it("renders sealed notice when reveal request is rejected", async () => {
    mockQueueFetch({
      id: "22222222-2222-4222-8222-222222222222",
      status: "rejected",
      reason: "Insufficient evidence.",
      approvalsCount: 1,
      requiredApprovals: 3,
      viewerDecision: "reject",
      createdAt: "2026-12-09T18:00:00.000Z",
      resolvedAt: "2026-12-09T18:05:00.000Z",
      revealedIdentity: null,
      audit: [],
    });
    render(<ModerationView live canReveal />);
    await waitFor(() => expect(screen.getByText("Reveal request rejected. Author identity remains sealed.")).toBeDefined());
  });

  it("requests audited identity view when approved reveal has not been unsealed yet", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("/api/reveal")) {
        const body = JSON.parse(String(init?.body ?? "{}"));
        expect(body).toEqual({
          action: "view",
          requestId: "22222222-2222-4222-8222-222222222222",
        });
        return new Response(
          JSON.stringify({
            revealedIdentity: { handle: "student_42", email: "student42@spill.test" },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          items: [
            {
              id: "11111111-1111-4111-8111-111111111111",
              reason: "Targeted harassment",
              content: "Reported anonymous spill",
              author: "Anonymous",
              reportedBy: "Community member",
              age: "2m ago",
              severity: "medium",
              context: "Review this report against the community rules.",
              status: "open",
              target: "spill",
              anonymousPost: true,
              reveal: {
                id: "22222222-2222-4222-8222-222222222222",
                status: "approved",
                reason: "Credible safety escalation requiring keyholder review.",
                approvalsCount: 3,
                requiredApprovals: 3,
                viewerDecision: "approve",
                createdAt: "2026-12-09T18:00:00.000Z",
                resolvedAt: "2026-12-09T18:10:00.000Z",
                revealedIdentity: null,
                audit: [],
              },
            },
          ],
          nextCursor: null,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<ModerationView live canReveal />);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "View revealed identity" })).toBeDefined(),
    );
    expect(screen.queryByText("@student_42")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "View revealed identity" }));
    await waitFor(() => expect(screen.getByText("@student_42")).toBeDefined());
    expect(screen.getByText("student42@spill.test")).toBeDefined();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/reveal",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("hides moderation actions for standalone keyholders while keeping reveal controls", async () => {
    mockQueueFetch(null);
    render(<ModerationView live canModerate={false} canReveal />);
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Three-key identity reveal" })).toBeDefined(),
    );
    expect(screen.queryByRole("button", { name: /Remove spill/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Dismiss report/i })).toBeNull();
    expect(screen.queryByRole("link", { name: /Campus issues/i })).toBeNull();
  });
});

describe("ModerationView keyholder queue, evidence, and moderation decisions", () => {
  it("renders Keyholder desk branding, Reveal requests badge, and reveal queue pill", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            items: [
              {
                id: "11111111-1111-4111-8111-111111111111",
                reason: "Targeted harassment",
                content: "Reported anonymous spill",
                author: "Anonymous",
                reportedBy: "Community member",
                age: "2m ago",
                severity: "high",
                context: "Review this report against the community rules.",
                status: "open",
                target: "spill",
                anonymousPost: true,
                reveal: {
                  id: "22222222-2222-4222-8222-222222222222",
                  status: "pending",
                  reason: "Credible safety escalation requiring keyholder review.",
                  approvalsCount: 1,
                  requiredApprovals: 3,
                  viewerDecision: null,
                  createdAt: "2026-12-09T18:00:00.000Z",
                  resolvedAt: null,
                  revealedIdentity: null,
                  audit: [],
                },
              },
            ],
            nextCursor: null,
            openCount: 1,
            pendingRevealCount: 2,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      ),
    );

    render(<ModerationView live canModerate={false} canReveal />);
    await waitFor(() => expect(screen.getAllByText("Keyholder desk").length).toBeGreaterThan(0));
    const revealsTab = screen.getByRole("button", { name: /Reveal requests/ });
    expect(within(revealsTab).getByText("2")).toBeDefined();
    expect(screen.getByText("Reveal 1/3 · Needs vote")).toBeDefined();
  });

  it("renders reported spill evidence, parent context, thread link, and previous reveal attempts", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            items: [
              {
                id: "11111111-1111-4111-8111-111111111111",
                postId: "33333333-3333-4333-8333-333333333333",
                reason: "Targeted harassment",
                content: "Reported anonymous spill with attachment",
                author: "Anonymous",
                reportedBy: "Community member",
                age: "2m ago",
                severity: "high",
                context: "Review this report against the community rules.",
                status: "open",
                target: "spill",
                anonymousPost: true,
                image: "/api/media/33333333-3333-4333-8333-333333333333",
                contentNote: "Safety note",
                pollOptions: ["Option A", "Option B"],
                parentPostContent: "Parent spill text",
                targetDeleted: false,
                reveal: {
                  id: "22222222-2222-4222-8222-222222222222",
                  status: "pending",
                  reason: "Corroborated safety threat.",
                  approvalsCount: 1,
                  requiredApprovals: 3,
                  viewerDecision: null,
                  createdAt: "2026-12-09T18:00:00.000Z",
                  resolvedAt: null,
                  revealedIdentity: null,
                  audit: [],
                  previousAttempts: [
                    {
                      id: "44444444-4444-4444-8444-444444444444",
                      status: "rejected",
                      reason: "Initial request lacked detail.",
                      certificateRef: null,
                      approvalsCount: 1,
                      requiredApprovals: 3,
                      createdAt: "2026-12-09T17:00:00.000Z",
                      resolvedAt: "2026-12-09T17:15:00.000Z",
                      audit: [
                        { event: "rejected", actor: "keyholder2", detail: "Need clearer context.", date: "2026-12-09T17:15:00.000Z" },
                      ],
                    },
                  ],
                },
              },
            ],
            nextCursor: null,
            openCount: 1,
            pendingRevealCount: 1,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      ),
    );

    render(<ModerationView live canReveal />);
    const img = await screen.findByAltText("Reported spill attachment");
    expect(img.getAttribute("src")).toContain("33333333-3333-4333-8333-333333333333");
    expect(screen.getByText(/Content note:\s*Safety note/)).toBeDefined();
    expect(screen.getByText(/Option A/)).toBeDefined();
    expect(screen.getByText(/Option B/)).toBeDefined();
    expect(screen.getByText(/Parent spill text/)).toBeDefined();
    const threadLink = screen.getByRole("link", { name: /View thread/i });
    expect(threadLink.getAttribute("href")).toBe("/post/33333333-3333-4333-8333-333333333333");
    expect(screen.getByText(/Previous reveal attempts \(1\)/)).toBeDefined();
  });

  it("validates warning note before sending warn decision", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("/api/community") && init?.method === "POST") {
        return new Response(null, { status: 204 });
      }
      return new Response(
        JSON.stringify({
          items: [
            {
              id: "11111111-1111-4111-8111-111111111111",
              reason: "Personal information",
              content: "Open spill for warning",
              author: "student_1",
              reportedBy: "1 community member",
              age: "5m ago",
              severity: "medium",
              context: "Review this report against the community rules.",
              status: "open",
              target: "spill",
              anonymousPost: false,
            },
          ],
          nextCursor: null,
          openCount: 1,
          pendingRevealCount: 0,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<ModerationView live canReveal={false} />);
    await waitFor(() => expect(screen.getByRole("button", { name: /Warn author/i })).toBeDefined());

    fireEvent.click(screen.getByRole("button", { name: /Warn author/i }));
    await waitFor(() =>
      expect(screen.getByText("Enter a warning note between 5 and 300 characters.")).toBeDefined(),
    );
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);

    const searchInput = screen.getByPlaceholderText("Search reports");
    const noteInput = screen.getAllByRole("textbox").find((element) => element !== searchInput);
    expect(noteInput).toBeDefined();
    fireEvent.change(noteInput!, { target: { value: "Please remove identifying details." } });
    fireEvent.click(screen.getByRole("button", { name: /Warn author/i }));

    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([url, init]) => String(url) === "/api/community" && init?.method === "POST")).toBe(true),
    );
    const postCall = fetchMock.mock.calls.find(([url, init]) => String(url) === "/api/community" && init?.method === "POST");
    expect(JSON.parse(String(postCall?.[1]?.body ?? "{}"))).toEqual({
      action: "reviewReport",
      reportId: "11111111-1111-4111-8111-111111111111",
      decision: "warn",
      note: "Please remove identifying details.",
    });
  });

  it("supports post-reveal suspend, keeps open badge at 0 on restore, and lifts account suspension", async () => {
    const postCalls: Record<string, unknown>[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (init?.method === "POST") {
        postCalls.push(JSON.parse(String(init.body ?? "{}")));
        return new Response(null, { status: 204 });
      }
      if (url.includes("status=reviewed")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: "11111111-1111-4111-8111-111111111111",
                reason: "Targeted harassment",
                content: "Reviewed anonymous spill",
                author: "Anonymous",
                reportedBy: "2 community members",
                age: "10m ago",
                severity: "high",
                context: "Review this report against the community rules.",
                status: "resolved",
                target: "spill",
                anonymousPost: true,
                restorable: true,
                canSuspendRevealedAuthor: true,
                authorRestorable: true,
              },
            ],
            nextCursor: null,
            openCount: 0,
            pendingRevealCount: 0,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          items: [],
          nextCursor: null,
          openCount: 0,
          pendingRevealCount: 0,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<ModerationView live canReveal />);
    fireEvent.click(screen.getByRole("button", { name: /Review history/i }));
    await waitFor(() => expect(screen.getByRole("button", { name: /Suspend revealed author/i })).toBeDefined());

    fireEvent.click(screen.getByRole("button", { name: /Suspend revealed author/i }));
    await waitFor(() => expect(postCalls.some((body) => body.decision === "suspend")).toBe(true));
    expect(postCalls.find((body) => body.decision === "suspend")).toMatchObject({
      action: "reviewReport",
      reportId: "11111111-1111-4111-8111-111111111111",
      decision: "suspend",
    });

    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Restore spill/i }).hasAttribute("disabled")).toBe(false),
    );
    fireEvent.click(screen.getByRole("button", { name: /Restore spill/i }));
    await waitFor(() =>
      expect(postCalls.some((body) => body.decision === "restore" && body.restoreTarget === "content")).toBe(true),
    );
    const reportsButton = screen.getByRole("button", { name: /^Reports/ });
    expect(within(reportsButton).queryByText("1")).toBeNull();

    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Lift account suspension/i }).hasAttribute("disabled")).toBe(false),
    );
    fireEvent.click(screen.getByRole("button", { name: /Lift account suspension/i }));
    await waitFor(() => expect(postCalls.some((body) => body.restoreTarget === "account")).toBe(true));
    expect(postCalls.find((body) => body.restoreTarget === "account")).toEqual({
      action: "reviewReport",
      reportId: "11111111-1111-4111-8111-111111111111",
      decision: "restore",
      restoreTarget: "account",
    });
  });
});
