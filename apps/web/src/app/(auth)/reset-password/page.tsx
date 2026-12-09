import type { Metadata } from "next";
import { hasAuthEmail, isLiveMode } from "@/server/auth";
import { RecoveryForm } from "../recovery-form";

export const metadata: Metadata = { title: "Choose a new password", robots: { index: false, follow: false } };

export default async function ResetPasswordPage({ searchParams }: { searchParams: Promise<{ token?: string | string[] }> }) {
  const { token } = await searchParams;
  return <RecoveryForm reset token={typeof token === "string" ? token : undefined} live={isLiveMode()} emailEnabled={hasAuthEmail()} />;
}
