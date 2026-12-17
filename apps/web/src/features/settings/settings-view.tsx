"use client";

import { appPath } from "@/lib/app-path";
import Link from "next/link";
import { useRef, useState, type FormEvent } from "react";
import { Bell, ChevronRight, EyeOff, Shield, UserRound } from "lucide-react";
import { PageHeading } from "@/components/ui/page-heading";
import { useSpill } from "@/providers/spill-provider";
import { authClient } from "@/lib/auth-client";
import { changeCommunity } from "@/lib/community-client";
import dialogStyles from "@/components/app/post-card.module.css";
import styles from "./settings-view.module.css";

export function SettingsView() {
  const { viewer, accountFilters, preferences, mutedWords, updateMutedWord, restoreAuthor, showNotice, storageReady, updatePreference } = useSpill();
  const deleteDialog = useRef<HTMLDialogElement>(null);
  const deleteTrigger = useRef<HTMLButtonElement>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [word, setWord] = useState("");
  const [savingWord, setSavingWord] = useState(false);
  const canOpenModerationDesk = Boolean(
    viewer?.moderator || (viewer as { revealApprover?: boolean } | undefined)?.revealApprover,
  );

  async function muteWord(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!word.trim() || savingWord) return;
    setSavingWord(true);
    if (await updateMutedWord(word, true)) setWord("");
    setSavingWord(false);
  }

  async function deleteAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setDeleting(true);
    setDeleteError("");
    try {
      const password = new FormData(event.currentTarget).get("password");
      await changeCommunity({ action: "deleteAccount", password });
      window.location.assign(new URL(appPath("/"), window.location.origin).href);
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : "Couldn’t delete the account.");
      setDeleting(false);
    }
  }

  async function signOut() {
    try {
      const { error } = await authClient.signOut();
      if (error) throw new Error(error.message);
      // Reload the app so previously cached authenticated routes are cleared.
      window.location.assign(new URL(appPath("/"), window.location.origin).href);
    } catch { showNotice("Couldn’t log out. Try again."); }
  }

  return (
    <div>
      <PageHeading title="Settings" description="Make Spill feel like your kind of space." />
      <div className={styles.content}>
        <section className={styles.section} aria-labelledby="privacy-title">
          <div className={styles.sectionHeading}>
            <EyeOff size={20} aria-hidden="true" />
            <div><h2 id="privacy-title">Privacy & identity</h2><p>Choose how you show up.</p></div>
          </div>
          <SettingToggle
            label="Anonymous by default"
            description="Start new spills with your identity hidden."
            checked={preferences.anonymousByDefault}
            disabled={!storageReady}
            onChange={() => updatePreference("anonymousByDefault", !preferences.anonymousByDefault)}
          />
        </section>

        <section className={styles.section} aria-labelledby="notifications-title">
          <div className={styles.sectionHeading}>
            <Bell size={20} aria-hidden="true" />
            <div><h2 id="notifications-title">Notifications</h2><p>Only the things you care about.</p></div>
          </div>
          <SettingToggle label="Reactions" description="When someone feels your spill." checked={preferences.reactionNotifications} disabled={!storageReady} onChange={() => updatePreference("reactionNotifications", !preferences.reactionNotifications)} />
          <SettingToggle label={viewer ? "Replies" : "Replies & mentions"} description="When someone replies to your spill." checked={preferences.replyNotifications} disabled={!storageReady} onChange={() => updatePreference("replyNotifications", !preferences.replyNotifications)} />
          {!viewer ? <SettingToggle label="Weekly digest" description="A calm recap, once a week." checked={preferences.weeklyDigest} disabled={!storageReady} onChange={() => updatePreference("weeklyDigest", !preferences.weeklyDigest)} /> : null}
        </section>

        <section className={styles.section} aria-labelledby="safety-title">
          <div className={styles.sectionHeading}>
            <Shield size={20} aria-hidden="true" />
            <h2 id="safety-title">Muted and blocked accounts</h2>
          </div>
          {(["muted", "blocked"] as const).map((filter) => {
            const action = filter === "muted" ? "Unmute" : "Unblock";
            return accountFilters[filter].map((author) => (
              <div className={styles.row} key={`${filter}-${author}`}>
                <span><strong>@{author}</strong><small>{filter === "muted" ? "Muted" : "Blocked"}</small></span>
                <button className={styles.restore} type="button" aria-label={`${action} @${author}`}
                  onClick={() => restoreAuthor(filter, author)}>{action}</button>
              </div>
            ));
          })}
          {storageReady && !accountFilters.muted.length && !accountFilters.blocked.length ? (
            <p className={styles.row}>You haven’t muted or blocked any accounts.</p>
          ) : null}
        </section>

        {viewer ? <section className={styles.section} aria-labelledby="muted-words-title">
          <div className={styles.sectionHeading}><EyeOff size={20} aria-hidden="true" />
            <div><h2 id="muted-words-title">Muted words</h2><p>Hide other people’s spills containing these words or phrases.</p></div>
          </div>
          <form className={styles.row} onSubmit={muteWord}>
            <label>Word or phrase <input className={styles.wordInput} value={word} maxLength={60} onChange={(event) => setWord(event.target.value)} /></label>
            <button type="submit" className={styles.restore} disabled={!storageReady || savingWord || !word.trim() || mutedWords.length >= 30}>Mute</button>
          </form>
          {mutedWords.map((item) => <div key={item} className={styles.row}><span>{item}</span>
            <button type="button" className={styles.restore} aria-label={`Unmute ${item}`} onClick={() => updateMutedWord(item, false)}>Unmute</button>
          </div>)}
        </section> : null}

        <section className={styles.section} aria-labelledby="account-title">
          <div className={styles.sectionHeading}>
            <UserRound size={20} aria-hidden="true" />
            <div><h2 id="account-title">Account</h2><p>The practical stuff.</p></div>
          </div>
          <div className={styles.linkRow}><span className={styles.linkLabel}>Email</span><span className={styles.value}>{viewer?.email ?? "sunflower@spill.local"}</span></div>
          <Link href="/community-rules" className={styles.linkRow}>Community rules <ChevronRight size={18} aria-hidden="true" /></Link>
          {viewer ? <Link href="/issues" className={styles.linkRow}>Campus issues <ChevronRight size={18} aria-hidden="true" /></Link> : null}
          {canOpenModerationDesk ? (
            <Link href="/admin" className={styles.linkRow}>
              {viewer?.moderator ? "Moderation desk" : "Keyholder desk"} <ChevronRight size={18} aria-hidden="true" />
            </Link>
          ) : null}
          {viewer ? <button type="button" onClick={signOut} className={`${styles.linkRow} ${styles.signOut}`}>Log out <ChevronRight size={18} aria-hidden="true" /></button>
            : <Link href="/" className={`${styles.linkRow} ${styles.signOut}`}>Log out <ChevronRight size={18} aria-hidden="true" /></Link>}
          {viewer ? <button ref={deleteTrigger} type="button" className={`${styles.linkRow} ${styles.signOut}`} onClick={() => {
            setDeleteError("");
            deleteDialog.current?.querySelector("form")?.reset();
            deleteDialog.current?.showModal();
          }}>Delete account</button> : null}
        </section>
      </div>
      {viewer ? <dialog
        ref={deleteDialog}
        className={dialogStyles.actionDialog}
        aria-labelledby="delete-account-title"
        onCancel={(event) => {
          if (deleting) event.preventDefault();
        }}
        onClose={() => {
          if (!deleting) deleteTrigger.current?.focus();
        }}
        onClick={(event) => {
          if (event.target === deleteDialog.current && !deleting) {
            deleteDialog.current?.close();
          }
        }}
      >
        <form onSubmit={deleteAccount}>
          <h2 id="delete-account-title" className="display-type">Delete your account?</h2>
          <p>Your profile and content will disappear, and you’ll be signed out on every device. This cannot be undone.</p>
          <label>Current password <input type="password" name="password" autoComplete="current-password" required /></label>
          {deleteError ? <p role="alert">{deleteError}</p> : null}
          <footer>
            <button type="button" disabled={deleting} onClick={() => deleteDialog.current?.close()}>Cancel</button>
            <button type="submit" disabled={deleting} className={dialogStyles.confirmDelete}>Delete account</button>
          </footer>
        </form>
      </dialog> : null}
    </div>
  );
}

function SettingToggle({ label, description, checked, disabled, onChange }: { label: string; description: string; checked: boolean; disabled?: boolean; onChange: () => void }) {
  return (
    <label className={styles.row}>
      <span><strong>{label}</strong><small>{description}</small></span>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={onChange} className="sr-only" />
      <span className={`${styles.switch} ${checked ? styles.switchOn : ""}`} aria-hidden="true"><span /></span>
    </label>
  );
}


