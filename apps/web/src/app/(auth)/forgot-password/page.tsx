import type { Metadata } from "next";
import { hasAuthEmail, isLiveMode } from "@/server/auth";
import { RecoveryForm } from "../recovery-form";

export const metadata: Metadata = { title: "Reset your password" };

export default function ForgotPasswordPage() {
  return <RecoveryForm live={isLiveMode()} emailEnabled={hasAuthEmail()} />;
}
