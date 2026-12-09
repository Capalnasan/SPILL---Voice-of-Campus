import type { Metadata } from "next";
import { ModerationView } from "@/features/admin/moderation-view";
import { canAccessModerationDesk, canApproveReveal, canModerate, getSpillSession, isLiveMode } from "@/server/auth";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";

export const metadata: Metadata = { title: "Moderation desk" };

export default async function AdminPage({
  searchParams,
}: {
  searchParams?: Promise<{ tab?: string }>;
}) {
  await connection();
  const live = isLiveMode();
  let isModerator = true;
  let canReveal = false;
  if (live) {
    const session = await getSpillSession(await headers());
    if (!session) redirect("/login");
    if (!canAccessModerationDesk(session.user)) redirect("/feed");
    isModerator = canModerate(session.user);
    canReveal = canApproveReveal(session.user);
  }
  const params = searchParams ? await searchParams : undefined;
  const initialTab =
    params?.tab === "reveals" && (!live || canReveal)
      ? "reveals"
      : params?.tab === "reviewed"
        ? "reviewed"
        : "open";
  return <ModerationView live={live} canModerate={isModerator} canReveal={canReveal} initialTab={initialTab} />;
}

