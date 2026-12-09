# Spill web MVP API

The Next.js app serves the UI and same-origin API. PostgreSQL stores account and community data. The local prototype remains available in development for presentation and existing test coverage.

| Resource | First release operations |
| --- | --- |
| `/api/auth/*` | Register, verify email, sign in, sign out, retrieve the current session, and reset a password. Managed by Better Auth. |
| `GET /api/health` | Runtime health check reporting service readiness (database and local Ollama connectivity in live mode). |
| `GET /api/community` | Retrieve up to 25 items per list with viewer-specific state and live `topics` counts. Use `q` for server search, `category` for AI topic filtering, `scope=saved` or `scope=following` for filtered feeds, and `postId` for a single conversation. Responses include opaque item IDs for `postBefore`, `replyAfter`, and `activityBefore`. |
| `POST /api/community` | Accept an `action` and its data. Write requests use the same origin and require a valid session. |
| `GET /api/community?moderation=1` | List moderator reports or reveal-eligible cases. Supports `status=open` (default), `status=reviewed`, `status=reveals`, `q`, and `before` for queue filtering, search, and pagination, returning `openCount`, `pendingRevealCount`, report evidence (`postId`, `image`, `contentNote`, `pollOptions`, `parentPostContent`, `targetDeleted`), and actionability flags (`restorable`, `authorRestorable`, `canSuspendRevealedAuthor`). Moderators (`SPILL_MODERATOR_EMAILS`) receive full moderation queues; standalone keyholders (`SPILL_REVEAL_APPROVER_EMAILS` without moderator role) receive reveal-only access to anonymous spill reports and `status=reveals` (`403` for non-keyholder moderators). |
| `POST /api/reveal` | Three-key identity reveal operations for authorized keyholders (`SPILL_REVEAL_APPROVER_EMAILS`, standalone or alongside `SPILL_MODERATOR_EMAILS`): `action="request"` (`reportId`, `reason`, optional `certificateRef` — emits `"safety"` notifications to keyholders linking `/admin?tab=reveals`), `action="decide"` (`requestId`, `decision` of `approve` or `reject`, optional `note` for approvals and required 10–300 char rationale `note` when `decision="reject"`), and `action="view"` (`requestId`) to perform an explicit audited identity view once 3 independent approvals unlock the reveal. Rejected requests are preserved in `reveal.previousAttempts` when a new request is filed. |
| `GET /api/media/{postId}` | Serve the sanitized photo for a visible spill to signed-in users, or to moderators and authorized reveal keyholders as evidence while an open report or identity reveal hold exists (even if the spill has been removed from public feeds). |
| `GET /api/issues` | List a member’s private campus issues. Moderators can request `desk=1`, `summary=week` or `summary=month`, structured committee `report=week` or `report=month`, or combined community + issue reporting via `communityReport=week` or `communityReport=month`. Sensitive issues require `SPILL_SENSITIVE_REVIEWER_EMAILS`. |
| `POST /api/issues` | Submit a private categorized issue (`action="submit"`) or, with moderation access, record its status and a note for the reporter (`action="review"`). |

| Action | Fields |
| --- | --- |
| `createPost` | `content`, `anonymous`, optional `contentNote`, `pollOptions`, and `image`. Photos accept still JPG, PNG, or WebP up to 512 KiB and 10 megapixels. |
| `editPost` | `postId`, `content` |
| `deletePost` | `postId` |
| `reply` | `postId`, `content`, optional `parentId` |
| `deleteReply` | `postId`, `replyId` |
| `reaction`, `bookmark` | `postId`, `enabled` |
| `replyReaction` | `postId`, `replyId`, `enabled` |
| `vote` | `postId`, zero-based `option` |
| `report` | `postId`, `reason`, optional `replyId` |
| `reportAccount` | `handle`, `reason` |
| `reviewReport` | `reportId`, `decision` of `remove`, `dismiss`, `warn`, `suspend`, or `restore`, optional `note` (required `5–300` characters for `warn` and recorded on moderation history), and optional `restoreTarget` (`"account"` to lift a post-reveal account suspension independently of spill restoration). Resolving a report bulk-resolves sibling open reports on the same target, supports post-reveal `suspend` once a three-key reveal is `approved`, and sends `"safety"` notifications (`Spill Safety`) to affected authors and reporters. |
| `deleteAccount` | `password`. Revokes all sessions and clears the profile and public content while preserving reply placeholders and retaining sealed evidence holds for content under active reports or identity reveal requests. |
| `profile` | `displayName`, `bio` |
| `anonymousDefault` | `enabled` |
| `notificationPreference` | `preference` of `reactions` or `replies`, `enabled` |
| `mutedWord` | `word`, `enabled` |
| `accountFilter` | `handle`, `kind` of `muted` or `blocked`, `enabled` |
| `hidePost` | `postId` |
| `readActivity` | Optional `notificationId`. Omitting it marks all activity read. |
| `follow` | `handle`, `enabled`. Following never identifies an anonymous spill’s author. |

Spill endpoints use structured errors with an `error` object containing a machine-readable `code` and a user-facing `message`. Server handlers verify the session and perform ownership checks. Moderation access is granted server-side to designated accounts (`SPILL_MODERATOR_EMAILS`), while standalone reveal keyholders (`SPILL_REVEAL_APPROVER_EMAILS`) are restricted to reveal-only `/admin` views and `/api/reveal` actions. Public post responses mask anonymous author information for every viewer and return only `ownedByViewer` to let the owner manage their post. The server keeps the author relationship for ownership and abuse handling, and preserves sealed evidence across `deleteAccount` while an active report or reveal hold exists.

Write operations enforce per-user hourly rate limits backed by PostgreSQL (`spill_write_limit` / sliding-hour checks), returning HTTP `429` (`RATE_LIMITED` on `/api/community` and `/api/reveal`, or `429` on `/api/issues`) when exceeded:
- `POST /api/community`: hourly quotas across content creation, editing, replies, reactions/bookmarks/votes, profile/preference/filter/follow mutations, reports (`createPost` 20/h, `editPost` 40/h, `reply` 80/h, `report` 20/h, `reportAccount` 20/h, `deleteAccount` 5/h, plus per-action hourly caps on all remaining community actions).
- `POST /api/issues`: `submit` is limited to 10 submissions per hour; moderator `review` actions are also hourly rate-limited.
- `POST /api/reveal`: `request`, `decide`, and `view` keyholder actions enforce per-user hourly limits and record immutable entries in `spill_identity_reveal_audit`.

`createPost`, `editPost`, and `reply` send the [moderation prompt](ai-moderation.md) to the local Ollama model before saving and persist the returned `category` on `spill_post`. A non-publish decision returns `422 PUBLICATION_REVIEW` with feedback, `decision`, `urgency`, `category`, and an optional `suggestedRewrite`. An unavailable or invalid provider response returns `503 MODERATION_UNAVAILABLE`. Private review is a separate submission through Campus issues.

See the roadmap for institutional pilot and release operations.
