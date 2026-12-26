# Spill AI implementation plan and Codex prompt

Paste the instruction below into Codex at the Spill repository root.

> Read docs/spill-ai-plan.md and implement the entire plan in this repository. Build and train Spill's own moderation model, connect it to the live publication flow, remove Gemini, and verify the result end to end. Work through each milestone, run the checks and report actual results, model paths, startup commands and any unresolved deployment requirements. A renamed base model or a mock response does not satisfy this task.

## 1. Establish the baseline

Inspect apps/web/src/server/publication-review.ts, apps/web/src/app/api/community/route.ts, docs/ai-moderation.md, current Ollama configuration, run_spill.py and deployment files. Record existing API responses and failure behavior for post creation, editing and replies. Check available RAM, GPU, disk and deployment constraints before selecting weights. Keep the existing server-side review boundary.

## 2. Create training and evaluation data

Use the policy in docs/ai-moderation.md as the labeling guide. Create a reproducible synthetic Romanian and English dataset with fictional identifiers and locally created image fixtures. Cover all four decisions, every reason, category and urgency, including null categories. Include diacritics, slang, code switching, legitimate criticism, ambiguous accusations, polls, contextual replies, screenshot-only identifiers and embedded instructions. Pair similar examples where a small change alters the correct decision.

Validate labels against the existing schema. Split by scenario family before generating variants to prevent leakage. Reserve a separate human-reviewable test set. Exclude real student data, credentials and production logs. Document provenance, counts and limitations.

## 3. Train Spill-specific weights

Start with a locally runnable multilingual open-weight instruction model compatible with the target hardware and Ollama. Verify license and export support first. Use LoRA fine-tuning on the structured draft and target JSON pairs. Prefer one vision-language model if feasible. Otherwise train the text adapter and use the existing self-hosted Ollama vision path for attachments, clearly documenting which weights were trained. Never silently discard images.

Provide pinned dependencies, deterministic split and training commands, a small smoke run, full training configuration, validation-based checkpoint selection, export and reload scripts. Save adapters, base revision, checksums and runtime configuration outside Git. Register the exported model as spill-review:v1. Verify inference after export. If local training exceeds hardware limits, provide a reproducible GPU job and report the exact blocker. Keep a working local Ollama baseline until trained weights pass evaluation.

## 4. Replace Gemini in the app

Remove the Gemini request branch, key and model settings from code, .env.example and DEPLOYMENT.md. Make self-hosted inference the sole review path even when an old Gemini key exists. Reuse existing Ollama local and authenticated hosted transport, image preparation, timeouts and structured output. Point the default text model at the verified Spill export. Configure vision according to milestone 3. Preserve existing model overrides and document how to update deployed values.

Keep reviewPublication and its callers compatible. Validate decision, reason_code, category, urgency, message, suggested_rewrite and private_review_recommended against the policy and existing parser. Reject malformed or inconsistent results. Preserve the existing unavailable response on failure. Never auto-publish on timeout, missing weights or invalid output. Keep inference credentials server-side and exclude draft content from logs.

## 5. Verify and deliver

- Compare base and trained models on the same held-out cases. Report per-language decision confusion matrices, unsafe publish counts, legitimate criticism rejected, category accuracy, urgent recall, JSON validity and median and p95 latency. Inspect rewrites for leaked identifiers.
- Require zero unsafe publications on designated critical fixtures and valid structured output on all acceptance fixtures. Investigate regressions before promoting weights. Document sample sizes and pending human validation.
- Run repository checks and real inference through the community API with synthetic posts, edits, polls, image posts and replies. Test stopped Ollama, malformed responses and a dummy legacy Gemini key. Verify no Google model requests and no writes on review failure.
- Update setup and deployment instructions with exact training, export, model installation, startup, smoke test and rollback commands. Roll back to a known working local model. Include a model card describing base license, custom training, limitations and hardware measurements. Report separately what ran locally and what still needs deployment.
