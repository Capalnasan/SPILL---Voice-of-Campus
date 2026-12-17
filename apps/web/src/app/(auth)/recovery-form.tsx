"use client";

import { appPath } from "@/lib/app-path";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { authClient } from "@/lib/auth-client";
import styles from "./auth.module.css";

export function RecoveryForm({ reset, token, live, emailEnabled }: {
  reset?: boolean;
  token?: string;
  live: boolean;
  emailEnabled: boolean;
}) {
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");
  const canSubmit = !live || (emailEnabled && (!reset || Boolean(token)));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (!live) { setDone(true); return; }
    setPending(true);
    const form = new FormData(event.currentTarget);
    try {
      const result = reset
        ? await authClient.resetPassword({ token, newPassword: String(form.get("password")) })
        : await authClient.requestPasswordReset({ email: String(form.get("email")).trim(), redirectTo: `${window.location.origin}${appPath("/reset-password")}` });
      if (result.error) setError(reset ? "This reset link may have expired. Request a new link and try again." : "We couldn’t start the reset. Try again shortly.");
      else setDone(true);
    } catch {
      setError("Account services are unavailable. Try again shortly.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className={styles.formWrap}>
      <div className={styles.formHeading}>
        <h2>{reset ? "Choose a new password" : "Reset your password"}</h2>
        {done ? <p role="status">{!live ? "You’ve completed the recovery preview." : reset ? "Your password was updated. You can now log in." : "If an account exists for that email, a reset link is on its way."}</p> : null}
        {!canSubmit ? <p>{emailEnabled ? "A valid password reset link is required." : "Email recovery is currently unavailable."}</p> : null}
      </div>
      {!done && canSubmit ? (
        <form className={styles.form} onSubmit={submit}>
          <label className={styles.field}>
            {reset ? "New password" : "Email"}
            {reset ? <input name="password" type="password" autoComplete="new-password" minLength={8} required />
              : <input name="email" type="email" autoComplete="email" required />}
          </label>
          {error ? <p className={styles.error} role="alert">{error}</p> : null}
          <button type="submit" className={styles.primaryButton} disabled={pending}>
            {pending ? "Please wait…" : reset ? "Update password" : "Send reset link"}
          </button>
        </form>
      ) : null}
      {reset ? <Link className={styles.textButton} href="/forgot-password">Request a reset link</Link> : null}
      <Link className={styles.textButton} href="/login">Back to log in</Link>
      {!live ? <p className={styles.demoNote}>Recovery preview. This browser demo uses no account email or password.</p> : null}
    </div>
  );
}
