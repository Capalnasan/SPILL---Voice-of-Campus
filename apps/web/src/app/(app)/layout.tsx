import { AppShell } from "@/components/app/app-shell";
import { SpillProvider } from "@/providers/spill-provider";
import { canApproveReveal, canModerate, getSpillSession, isLiveMode } from "@/server/auth";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";

export default async function LoggedInLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  await connection();
  let viewer: { name: string; email: string; moderator?: boolean; revealApprover?: boolean } | undefined;
  if (isLiveMode()) {
    const session = await getSpillSession(await headers());
    if (!session) redirect("/login");
    viewer = {
      name: session.user.name,
      email: session.user.email,
      moderator: canModerate(session.user),
      revealApprover: canApproveReveal(session.user),
    };
  }
  return (
    <SpillProvider viewer={viewer}>
      <AppShell>{children}</AppShell>
    </SpillProvider>
  );
}

