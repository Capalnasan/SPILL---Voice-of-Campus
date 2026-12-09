import type { KeyboardEvent } from "react";

export function navigateTabs(event: KeyboardEvent<HTMLDivElement>) {
  const tabs = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
  const current = tabs.findIndex((tab) => tab === event.target);
  if (current < 0) return;
  const destinations: Record<string, number | undefined> = {
    ArrowLeft: current - 1,
    ArrowRight: current + 1,
    Home: 0,
    End: tabs.length - 1,
  };
  const destination = destinations[event.key];
  if (destination === undefined) return;
  event.preventDefault();
  const next = tabs[(destination + tabs.length) % tabs.length];
  next.focus();
  next.click();
}
