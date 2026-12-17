"use client";

import { appPath } from "@/lib/app-path";
import Image from "next/image";
import Link from "next/link";
import {
  Bookmark,
  EyeOff,
  Flag,
  Heart,
  MessageCircle,
  MoreHorizontal,
  Pencil,
  Share2,
  Trash2,
  UserRoundPlus,
  UserRoundX,
  VolumeX,
} from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { useSpill } from "@/providers/spill-provider";
import { PublicationFeedback } from "@/components/ui/publication-feedback";
import type { PublicationError } from "@/lib/community-client";
import type { Post } from "@/types/models";
import { Avatar } from "./avatar";
import { PostActionDialog } from "./post-action-dialog";
import styles from "./post-card.module.css";

export function PostCard({ post }: { post: Post }) {
  const { viewer, blockAuthor, followAuthor, hidePost, muteAuthor, removePost, toggleLike, toggleSaved, updatePost, voteInPoll } = useSpill();
  const [shareState, setShareState] = useState<"idle" | "shared" | "copied">("idle");
  const [menuOpen, setMenuOpen] = useState(false);
  const [dialog, setDialog] = useState<"report" | "reportAccount" | "delete" | null>(null);
  const menuId = useId();
  const menuRef = useRef<HTMLDivElement>(null);
  const menuTrigger = useRef<HTMLButtonElement>(null);
  const [editing, setEditing] = useState(false);
  const [editPending, setEditPending] = useState(false);
  const [editError, setEditError] = useState<PublicationError>();
  const [draft, setDraft] = useState(post.content);
  const [feedback, setFeedback] = useState("");

  useEffect(() => {
    if (menuOpen) menuRef.current?.querySelector("button")?.focus();
  }, [menuOpen]);

  useEffect(() => {
    if (!menuOpen) return;
    function handlePointerDown(event: PointerEvent) {
      const target = event.target;
      if (target instanceof Node && !menuRef.current?.contains(target) && !menuTrigger.current?.contains(target)) {
        setMenuOpen(false);
      }
    }
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [menuOpen]);

  useEffect(() => {
    if (shareState === "idle") return;
    const timeout = window.setTimeout(() => setShareState("idle"), 1800);
    return () => window.clearTimeout(timeout);
  }, [shareState]);

  useEffect(() => {
    if (!feedback) return;
    const timeout = window.setTimeout(() => setFeedback(""), 2200);
    return () => window.clearTimeout(timeout);
  }, [feedback]);

  async function handleShare() {
    const url = `${window.location.origin}${appPath(`/post/${post.id}`)}`;

    try {
      if (navigator.share) {
        await navigator.share({ title: `@${post.author} on Spill`, text: post.content, url });
        setShareState("shared");
        return;
      }
      await navigator.clipboard.writeText(url);
      setShareState("copied");
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      setShareState("idle");
    }
  }

  const postHref = `/post/${post.id}`;
  const isOwnPost = post.ownedByViewer ?? (post.author === "sunflower" || post.id.startsWith("spill-"));

  function closeMenu() {
    setMenuOpen(false);
    menuTrigger.current?.focus();
  }

  function closeDialog() {
    setDialog(null);
    window.requestAnimationFrame(() => menuTrigger.current?.focus());
  }

  function handleMenuKey(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      closeMenu();
      return;
    }
    const items = Array.from(event.currentTarget.querySelectorAll("button"));
    const index = items.findIndex((item) => item === document.activeElement);
    const destinations: Record<string, number | undefined> = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: items.length - 1 };
    const next = destinations[event.key];
    if (next === undefined) return;
    event.preventDefault();
    items[(next + items.length) % items.length]?.focus();
  }

  async function saveEdit() {
    if (!draft.trim() || editPending) return;
    setEditPending(true);
    setEditError(undefined);
    const result = await updatePost(post.id, draft);
    setEditPending(false);
    if (!result.ok) { setEditError(result); return; }
    setEditing(false);
    setFeedback("Your spill was updated.");
  }

  return (
    <article className={styles.card}>
      <Avatar avatar={post.avatar} avatarTone={post.avatarTone} size="large" label={`${post.author} avatar`} />

      <div className={styles.body}>
        <header className={styles.header}>
          <div className={styles.meta}>
            <Link href={postHref}><strong>{post.author}</strong></Link>
            <span className={styles.topic}>{post.topic}</span>
            <div className={styles.byline}>
              <time>{post.time === "now" ? "Just now" : `${post.time} ago`}</time>
              {post.anonymous && post.author.toLowerCase() !== "anonymous" ? <span>Anonymous</span> : null}
            </div>
          </div>
          <button
            className={styles.more}
            type="button"
            aria-label={`More options for ${post.author}’s spill`}
            aria-expanded={menuOpen}
            aria-haspopup="menu"
            aria-controls={menuOpen ? menuId : undefined}
            ref={menuTrigger}
            onClick={() => setMenuOpen((open) => !open)}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown" && !menuOpen) {
                event.preventDefault();
                setMenuOpen(true);
              }
            }}
          >
            <MoreHorizontal aria-hidden="true" />
          </button>
          {menuOpen ? (
            <div id={menuId} ref={menuRef} className={styles.menu} role="menu" aria-label="Spill actions"
              onKeyDown={handleMenuKey} onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget) && event.relatedTarget !== menuTrigger.current) {
                  setMenuOpen(false);
                }
              }}>
              {isOwnPost ? (
                <>
                  <button type="button" role="menuitem" tabIndex={-1} onClick={() => { setDraft(post.content); setEditError(undefined); setEditing(true); closeMenu(); }}>
                    <Pencil aria-hidden="true" /> Edit spill
                  </button>
                  <button className={styles.dangerAction} type="button" role="menuitem" tabIndex={-1} onClick={() => { closeMenu(); setDialog("delete"); }}>
                    <Trash2 aria-hidden="true" /> Delete spill
                  </button>
                </>
              ) : (
                <>
                  <button type="button" role="menuitem" tabIndex={-1} onClick={() => { closeMenu(); setDialog("report"); }}>
                    <Flag aria-hidden="true" /> Report spill
                  </button>
                  {viewer && !post.anonymous ? <button type="button" role="menuitem" tabIndex={-1}
                    onClick={() => { closeMenu(); setDialog("reportAccount"); }}><Flag aria-hidden="true" /> Report account</button> : null}
                  <button type="button" role="menuitem" tabIndex={-1} onClick={() => { setMenuOpen(false); hidePost(post.id); }}>
                    <EyeOff aria-hidden="true" /> Hide spill
                  </button>
                  {!post.anonymous ? <button type="button" role="menuitem" tabIndex={-1} onClick={() => { setMenuOpen(false); muteAuthor(post.author); }}>
                    <VolumeX aria-hidden="true" /> Mute @{post.author}
                  </button> : null}
                  {viewer && !post.anonymous ? <button type="button" role="menuitem" tabIndex={-1} onClick={() => {
                    closeMenu();
                    followAuthor(post.author, !post.followingAuthor);
                  }}><UserRoundPlus aria-hidden="true" /> {post.followingAuthor ? "Unfollow" : "Follow"} @{post.author}</button> : null}
                  {!post.anonymous ? <button className={styles.dangerAction} type="button" role="menuitem" tabIndex={-1} onClick={() => { setMenuOpen(false); blockAuthor(post.author); }}>
                    <UserRoundX aria-hidden="true" /> Block @{post.author}
                  </button> : null}
                </>
              )}
            </div>
          ) : null}
        </header>

        {post.contentNote ? (
          <p className={styles.contentNote}><Flag aria-hidden="true" /> Content note: {post.contentNote}</p>
        ) : null}

        {editing ? (
          <div className={styles.editPanel}>
            <label className="sr-only" htmlFor={`edit-${post.id}`}>Edit spill</label>
            <textarea id={`edit-${post.id}`} value={draft} disabled={editPending} maxLength={500} onChange={(event) => setDraft(event.target.value)} />
            {editError ? <PublicationFeedback error={editError}
              onRewrite={(text) => { setDraft(text); setEditError(undefined); }} /> : null}
            <div>
              <button type="button" disabled={editPending} onClick={() => { setDraft(post.content); setEditing(false); }}>Cancel</button>
              <button type="button" onClick={saveEdit} disabled={!draft.trim() || editPending}>{editPending ? "Checking…" : "Save changes"}</button>
            </div>
          </div>
        ) : (
          <Link className={styles.contentLink} href={postHref}>
            <p className={`${styles.content} display-type`}>{post.content}</p>
            {post.image ? (
              <span className={styles.imageFrame}>
                <Image
                  src={post.image}
                  alt="Attached photo"
                  fill
                  unoptimized={post.image.startsWith("data:") || post.image.startsWith(appPath("/api/media/"))}
                  sizes="(max-width: 759px) calc(100vw - 88px), (max-width: 1179px) calc(100vw - 190px), 670px"
                />
              </span>
            ) : null}
          </Link>
        )}

        {post.poll ? (
          <fieldset className={styles.poll}>
            <legend className="sr-only">Vote in this poll</legend>
            {post.poll.options.map((option, index) => (
              <button
                type="button"
                key={option.label}
                className={post.poll?.selectedOption === index ? styles.pollSelected : ""}
                aria-pressed={post.poll?.selectedOption === index}
                disabled={post.poll?.selectedOption !== undefined}
                onClick={() => voteInPoll(post.id, index)}
              >
                <i style={{ width: `${option.percentage}%` }} aria-hidden="true" />
                <span>{option.label}</span>
                <strong>{option.percentage}%</strong>
              </button>
            ))}
            <small>{post.poll.votes} {post.poll.votes === 1 ? "vote" : "votes"}{post.poll.selectedOption !== undefined ? " · You voted" : ""}</small>
          </fieldset>
        ) : null}

        <footer className={styles.actions}>
          <button
            className={post.liked ? styles.liked : ""}
            type="button"
            aria-label={post.liked ? `Unlike. ${post.likes} likes` : `Like. ${post.likes} likes`}
            aria-pressed={post.liked}
            onClick={() => toggleLike(post.id)}
          >
            <Heart aria-hidden="true" fill={post.liked ? "currentColor" : "none"} />
            <span>{post.likes}</span>
          </button>
          <Link href={postHref} aria-label={`Read ${post.replies} replies`}>
            <MessageCircle aria-hidden="true" />
            <span>{post.replies}</span>
          </Link>
          <button
            className={post.saved ? styles.saved : ""}
            type="button"
            aria-label={post.saved ? "Remove from saved" : "Save spill"}
            aria-pressed={post.saved}
            onClick={() => toggleSaved(post.id)}
          >
            <Bookmark aria-hidden="true" fill={post.saved ? "currentColor" : "none"} />
            <span className={styles.actionLabel}>{post.saved ? "Saved" : "Save"}</span>
          </button>
          <button type="button" onClick={handleShare} aria-label="Share spill">
            <Share2 aria-hidden="true" />
            <span className={styles.actionLabel} aria-live="polite">
              {shareState === "idle" ? "Share" : shareState === "copied" ? "Copied" : "Shared"}
            </span>
          </button>
        </footer>
        {feedback ? <p className={styles.feedback} role="status">{feedback}</p> : null}
      </div>
      {dialog ? <PostActionDialog action={dialog === "delete" ? "delete" : "report"} target={dialog === "reportAccount" ? "account" : "spill"} post={post} live={Boolean(viewer)}
        onClose={closeDialog}
        onDelete={() => removePost(post.id)}
        onReport={(message) => { setFeedback(message); closeDialog(); }} /> : null}
    </article>
  );
}
