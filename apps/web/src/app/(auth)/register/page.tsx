import type { Metadata } from "next";
import { AuthForm } from "../auth-form";
import { allowedEmailDomains, hasAuthEmail, isLiveMode } from "@/server/auth";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Create an account",
  description: "Create a pseudonymous Spill profile and find your community.",
};

export default function RegisterPage() {
  return (
    <AuthForm
      mode="register"
      live={isLiveMode()}
      emailEnabled={hasAuthEmail()}
      allowedDomains={allowedEmailDomains()}
    />
  );
}
