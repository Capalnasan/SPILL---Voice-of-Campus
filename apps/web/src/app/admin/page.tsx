import type { Metadata } from "next";
import { ModerationView } from "@/features/admin/moderation-view";
import { canModerate, getSpillSession, isLiveMode } from "@/server/auth";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";

export const metadata: Metadata = { title: "Moderation desk" };

export default async function AdminPage() {
  await connection();
  const live = isLiveMode();
  if (live) {
    const session = await getSpillSession(await headers());
    if (!session) redirect("/login");
    if (!canModerate(session.user)) redirect("/feed");
  }
  return <ModerationView live={live} />;
}

