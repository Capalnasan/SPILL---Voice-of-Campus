"use client";

import Image from "next/image";
import {
  BarChart3,
  Globe2,
  Image as ImageIcon,
  Plus,
  TriangleAlert,
  VenetianMask,
  X,
} from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type MouseEvent,
} from "react";
import { useSpill } from "@/providers/spill-provider";
import { MAX_LIVE_IMAGE_BYTES, POST_IMAGE_TYPES } from "@/lib/media-limits";
import { PublicationFeedback } from "@/components/ui/publication-feedback";
import type { PublicationError } from "@/lib/community-client";
import styles from "./composer-modal.module.css";

const MAX_LENGTH = 500;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;

export function ComposerModal() {
  const { viewer, addPost, closeComposer, composerOpen, preferences } = useSpill();
  const [pending, setPending] = useState(false);
  const [publishError, setPublishError] = useState<PublicationError>();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const [content, setContent] = useState("");
  const [anonymousOverride, setAnonymousOverride] = useState<boolean>();
  const anonymous = anonymousOverride ?? preferences.anonymousByDefault;
  const [pollOpen, setPollOpen] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  const [image, setImage] = useState<string>();
  const [imageName, setImageName] = useState("");
  const [photoError, setPhotoError] = useState("");
  const [pollOptions, setPollOptions] = useState(["", ""]);
  const [contentNote, setContentNote] = useState("");

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (composerOpen && !dialog.open) {
      previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      dialog.showModal();
      window.requestAnimationFrame(() => textareaRef.current?.focus());
    } else if (!composerOpen && dialog.open) {
      dialog.close();
      const previousFocus = previousFocusRef.current;
      previousFocusRef.current = null;
      window.requestAnimationFrame(() => previousFocus?.focus());
    }
  }, [composerOpen]);

  const completePollOptions = pollOptions.map((option) => option.trim()).filter(Boolean);
  const duplicatePollOptions = new Set(completePollOptions.map((o) => o.toLowerCase())).size !== completePollOptions.length;
  const pollValid = !pollOpen || (completePollOptions.length >= 2 && !duplicatePollOptions);

  function resetComposer() {
    setPublishError(undefined);
    setContent("");
    setPollOpen(false);
    setNoteOpen(false);
    setImage(undefined);
    setImageName("");
    setPhotoError("");
    setPollOptions(["", ""]);
    setContentNote("");
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  function handleClose() {
    setAnonymousOverride(undefined);
    closeComposer();
  }

  function handleBackdropClick(event: MouseEvent<HTMLDialogElement>) {
    if (event.target === dialogRef.current) handleClose();
  }

  function handlePhoto(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;

    if (!POST_IMAGE_TYPES.includes(file.type) || file.size > (viewer ? MAX_LIVE_IMAGE_BYTES : MAX_IMAGE_BYTES)) {
      setPhotoError(viewer ? "Choose a JPG, PNG, or WebP up to 512 KB." : "Choose a JPG, PNG, or WebP image under 4 MB.");
      event.target.value = "";
      return;
    }

    const reader = new FileReader();
    reader.addEventListener("load", () => {
      if (typeof reader.result === "string") {
        setImage(reader.result);
        setImageName(file.name);
        setPhotoError("");
      }
    });
    reader.readAsDataURL(file);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedContent = content.trim();

    if (!trimmedContent) {
      textareaRef.current?.focus();
      return;
    }
    if (!pollValid) return;

    setPending(true);
    setPublishError(undefined);
    const saved = await addPost({
      content: trimmedContent,
      anonymous,
      image,
      contentNote: noteOpen ? contentNote : undefined,
      pollOptions: pollOpen ? completePollOptions : undefined,
    });
    setPending(false);
    if (!saved.ok) { setPublishError(saved); return; }
    resetComposer();
    handleClose();
  }

  return (
    <dialog
      className={styles.dialog}
      ref={dialogRef}
      aria-labelledby="composer-title"
      aria-describedby="composer-description"
      onCancel={(event) => {
        event.preventDefault();
        handleClose();
      }}
      onClick={handleBackdropClick}
    >
      <form className={styles.form} onSubmit={handleSubmit}>
        <div className={styles.handle} aria-hidden="true" />
        <header className={styles.header}>
          <button type="button" onClick={handleClose} aria-label="Close composer">
            <X aria-hidden="true" />
          </button>
          <h2 className="display-type" id="composer-title">Create a spill</h2>
          <span aria-hidden="true" />
        </header>

        <p className="sr-only" id="composer-description">
          Share a message with the Spill community. Your spill can be up to 500 characters.
        </p>

        <div className={styles.editor}>
          <label className="sr-only" htmlFor="spill-content">Your spill</label>
          <textarea
            id="spill-content"
            ref={textareaRef}
            value={content}
            maxLength={MAX_LENGTH}
            onChange={(event) => setContent(event.target.value)}
            placeholder="Say it like you mean it…"
          />
          <output aria-live={content.length >= MAX_LENGTH - 50 ? "polite" : "off"}>{content.length} / {MAX_LENGTH}</output>
        </div>

        <div className={`${styles.settingRow} ${styles.audienceRow}`}>
          <Globe2 aria-hidden="true" />
          <span><strong>Everyone on campus</strong><small>Visible in the public campus feed.</small></span>
        </div>

        <button
          className={styles.settingRow}
          type="button"
          role="switch"
          aria-checked={anonymous}
          onClick={() => setAnonymousOverride(!anonymous)}
        >
          <VenetianMask aria-hidden="true" />
          <span><strong>Post anonymously</strong><small>Your username won’t be shown.</small></span>
          <i className={`${styles.switch} ${anonymous ? styles.switchOn : ""}`} aria-hidden="true"><b /></i>
        </button>

        <fieldset className={styles.extras}>
          <legend className="sr-only">Add to your spill</legend>
          <button
            className={image ? styles.extraActive : ""}
            type="button"
            aria-pressed={Boolean(image)}
            onClick={() => fileInputRef.current?.click()}
          >
            <ImageIcon aria-hidden="true" /><span>Photo</span>
          </button>
          <button
            className={pollOpen ? styles.extraActive : ""}
            type="button"
            aria-pressed={pollOpen}
            onClick={() => setPollOpen((current) => !current)}
          >
            <BarChart3 aria-hidden="true" /><span>Poll</span>
          </button>
          <button
            className={noteOpen ? styles.extraActive : ""}
            type="button"
            aria-pressed={noteOpen}
            onClick={() => setNoteOpen((current) => !current)}
          >
            <TriangleAlert aria-hidden="true" /><span>Content note</span>
          </button>
        </fieldset>

        <input
          className="sr-only"
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          onChange={handlePhoto}
        />

        {photoError ? <p className={styles.error} role="alert">{photoError}</p> : null}
        {publishError ? <PublicationFeedback className={styles.error} error={publishError} onPrivateReview={handleClose}
          onRewrite={(text) => { setContent(text); setPublishError(undefined); textareaRef.current?.focus(); }} /> : null}

        {image ? (
          <section className={styles.photoPreview} aria-label="Photo attachment preview">
            <div><Image src={image} alt="Selected attachment preview" fill unoptimized sizes="560px" /></div>
            <span>{imageName}</span>
            <button
              type="button"
              aria-label="Remove photo"
              onClick={() => {
                setImage(undefined);
                setImageName("");
                if (fileInputRef.current) fileInputRef.current.value = "";
              }}
            ><X aria-hidden="true" /></button>
          </section>
        ) : null}

        {pollOpen ? (
          <fieldset className={styles.pollEditor}>
            <legend>Poll choices</legend>
            {pollOptions.map((option, index) => (
              <div key={`poll-option-${index}`}>
                <label className="sr-only" htmlFor={`poll-option-${index}`}>Option {index + 1}</label>
                <input
                  id={`poll-option-${index}`}
                  value={option}
                  maxLength={70}
                  placeholder={`Option ${index + 1}`}
                  onChange={(event) => setPollOptions((current) =>
                    current.map((item, itemIndex) => itemIndex === index ? event.target.value : item),
                  )}
                />
                {pollOptions.length > 2 ? (
                  <button
                    type="button"
                    aria-label={`Remove option ${index + 1}`}
                    onClick={() => setPollOptions((current) => current.filter((_, itemIndex) => itemIndex !== index))}
                  ><X aria-hidden="true" /></button>
                ) : null}
              </div>
            ))}
            {pollOptions.length < 4 ? (
              <button className={styles.addOption} type="button" onClick={() => setPollOptions((current) => [...current, ""])}>
                <Plus aria-hidden="true" /> Add option
              </button>
            ) : null}
            {!pollValid ? (
              <p className={styles.error}>
                {completePollOptions.length < 2 ? "Add at least two choices." : "Poll choices must be different."}
              </p>
            ) : null}
          </fieldset>
        ) : null}

        {noteOpen ? (
          <div className={styles.noteEditor}>
            <label htmlFor="content-note">Content note <span>optional</span></label>
            <input
              id="content-note"
              value={contentNote}
              maxLength={80}
              placeholder="e.g. Mentions grief"
              onChange={(event) => setContentNote(event.target.value)}
            />
            <small>Readers will see this before the spill.</small>
          </div>
        ) : null}

        <footer className={styles.footer}>
          <button className={styles.cancel} type="button" onClick={handleClose}>Cancel</button>
          <button className={styles.submit} type="submit" disabled={!content.trim() || !pollValid || pending}>{pending ? "Checking…" : "Post"}</button>
        </footer>
      </form>
    </dialog>
  );
}
