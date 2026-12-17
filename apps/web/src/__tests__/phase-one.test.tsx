import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { validate } from "@/app/(auth)/auth-form";
import { isAllowedEmailDomain } from "@/lib/email-domains";
import { ComposerModal } from "@/components/app/composer-modal";
import { PostCard } from "@/components/app/post-card";
import { ActivityView } from "@/features/activity/activity-view";
import { ModerationView } from "@/features/admin/moderation-view";
import { QuickComposer } from "@/features/feed/quick-composer";
import { SettingsView } from "@/features/settings/settings-view";
import { SpillProvider, useSpill } from "@/providers/spill-provider";

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute("open");
  };
});

beforeEach(() => window.localStorage.clear());

function ComposerHarness() {
  const { openComposer, posts } = useSpill();
  return (
    <>
      <button type="button" onClick={openComposer}>Open composer</button>
      <output data-testid="latest-post">{posts[0]?.content}</output>
      <ComposerModal />
    </>
  );
}

function PostHarness() {
  const { posts } = useSpill();
  return posts[1] ? <PostCard post={posts[1]} /> : null;
}

describe("Phase 1 frontend interactions", () => {
  it("validates auth fields before submission", () => {
    const errors = validate(
      { pseudonym: "x", email: "not-an-email", password: "short", agreed: false },
      "register",
    );
    expect(errors.pseudonym).toBeDefined();
    expect(errors.email).toBeDefined();
    expect(errors.password).toBeDefined();
    expect(errors.agreed).toBeDefined();
  });

  it("accepts UPT email domains and rejects deceptive domain suffixes", () => {
    const allowed = ["upt.ro", "*.upt.ro"];
    for (const email of ["user@upt.ro", "user@student.upt.ro", "user@cs.student.UPT.RO"]) {
      expect(isAllowedEmailDomain(email, allowed)).toBe(true);
    }
    for (const email of ["user@gmail.com", "user@fakeupt.ro", "user@upt.ro.example.com", "user@.upt.ro", "user@x..upt.ro"]) {
      expect(isAllowedEmailDomain(email, allowed)).toBe(false);
    }
    expect(validate({ pseudonym: "example", email: "user@gmail.com", password: "password123", agreed: true }, "register", allowed).email).toBeDefined();
  });

  it("creates a spill with a content note", async () => {
    render(<SpillProvider><ComposerHarness /></SpillProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Open composer" }));
    fireEvent.change(screen.getByLabelText("Your spill"), { target: { value: "A test spill" } });
    fireEvent.click(screen.getByRole("button", { name: "Content note" }));
    fireEvent.change(screen.getByLabelText(/Content note/), { target: { value: "Mentions exams" } });
    const dialog = screen.getByRole("dialog", { name: "Create a spill" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Post" }));
    expect(screen.getByTestId("latest-post").textContent).toBe("A test spill");
    await waitFor(() => expect(dialog.hasAttribute("open")).toBe(false));
  });

  it("handles post reactions and reports", () => {
    render(<SpillProvider><PostHarness /></SpillProvider>);
    fireEvent.click(screen.getByRole("button", { name: /Like\. 87 likes/ }));
    expect(screen.getByRole("button", { name: /Unlike\. 88 likes/ })).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: /More options/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Report spill" }));
    const report = within(screen.getByRole("dialog", { name: "Report spill" }));
    fireEvent.change(report.getByLabelText("Reason"), { target: { value: "Spam" } });
    fireEvent.click(report.getByRole("button", { name: "Save report" }));
    expect(screen.getByRole("status").textContent).toMatch(/Report saved on this device/);
  });

  it("moves moderation reports through the queue", () => {
    render(<ModerationView />);
    fireEvent.click(screen.getByRole("button", { name: /Remove & notify/ }));
    expect(screen.getByRole("status").textContent).toContain("SP-1048 actioned");
  });

  it("shares the anonymous default between settings and both composers", async () => {
    render(
      <SpillProvider>
        <SettingsView />
        <QuickComposer />
        <ComposerModal />
      </SpillProvider>,
    );

    const preference = screen.getByRole("checkbox", { name: /Anonymous by default/ });
    const quickSwitch = screen.getByRole("switch", { name: /Post anonymously/ });
    expect((preference as HTMLInputElement).checked).toBe(true);
    expect(quickSwitch.getAttribute("aria-checked")).toBe("true");

    await waitFor(() => expect(window.localStorage.getItem("spill.settings.v2")).not.toBeNull());
    fireEvent.click(preference);
    expect(quickSwitch.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: /What.s on your mind/ }));

    const dialog = screen.getByRole("dialog", { name: "Create a spill" });
    expect(within(dialog).getByRole("switch", { name: /Post anonymously/ }).getAttribute("aria-checked")).toBe("false");
    await waitFor(() => expect(window.localStorage.getItem("spill.settings.v2")).toContain('"anonymousByDefault":false'));
  });

  it("persists activity read state", async () => {
    const firstRender = render(<SpillProvider><ActivityView /></SpillProvider>);
    await waitFor(() => expect(window.localStorage.getItem("spill.activity.v1")).not.toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Mark all read" }));
    expect(screen.queryByRole("button", { name: "Mark all read" })).toBeNull();
    await waitFor(() => expect(window.localStorage.getItem("spill.activity.v1")).toContain('"unread":false'));
    firstRender.unmount();

    render(<SpillProvider><ActivityView /></SpillProvider>);
    await waitFor(() => expect(screen.queryByRole("button", { name: "Mark all read" })).toBeNull());
  });
});
