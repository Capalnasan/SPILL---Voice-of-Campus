# Spill web MVP API

The Next.js app serves the UI and same-origin API. PostgreSQL stores account and community data. The local prototype remains available in development for presentation and existing test coverage.

| Resource | First release operations |
| --- | --- |
| `/api/auth/*` | Register, verify email, sign in, sign out, retrieve the current session, and reset a password. Managed by Better Auth. |
| `GET /api/community` | Retrieve up to 25 items per list with viewer-specific state. Use `q` for server search, `scope=saved` or `scope=following` for filtered feeds, and `postId` for a single conversation. Responses include opaque item IDs for `postBefore`, `replyAfter`, and `activityBefore`. |
| `POST /api/community` | Accept an `action` and its data. Write requests use the same origin and require a valid session. |
| `GET /api/community?moderation=1` | List moderator reports. Supports `status=reviewed`, `q`, and `before` for review history, search, and pagination. |
| `GET /api/media/{postId}` | Serve the sanitized photo for a visible spill to signed-in users. |
| `GET /api/issues` | List a member’s private campus issues. Moderators can request `desk=1` or `summary=week` or `summary=month`. Sensitive issues require an additional permission. |
| `POST /api/issues` | Submit a private categorized issue or, with moderation access, record its status and a note for the reporter. |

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
| `reviewReport` | `reportId`, `decision` of `remove`, `dismiss`, `suspend`, or `restore` |
| `deleteAccount` | `password`. Revokes all sessions and clears the profile and content while preserving reply placeholders. |
| `profile` | `displayName`, `bio` |
| `anonymousDefault` | `enabled` |
| `notificationPreference` | `preference` of `reactions` or `replies`, `enabled` |
| `mutedWord` | `word`, `enabled` |
| `accountFilter` | `handle`, `kind` of `muted` or `blocked`, `enabled` |
| `hidePost` | `postId` |
| `readActivity` | Optional `notificationId`. Omitting it marks all activity read. |
| `follow` | `handle`, `enabled`. Following never identifies an anonymous spill’s author. |

Spill endpoints use structured errors with an `error` object containing a machine-readable `code` and a user-facing `message`. Server handlers verify the session and perform ownership checks. Moderation access is granted server-side to designated accounts. Public post responses mask anonymous author information for every viewer and return only `ownedByViewer` to let the owner manage their post. The server keeps the author relationship for ownership and abuse handling.

`createPost`, `editPost`, and `reply` send the [moderation prompt](ai-moderation.md) to the local Ollama model before saving. A non-publish decision returns `422 PUBLICATION_REVIEW` with feedback, the decision and an optional suggested rewrite. An unavailable or invalid provider response returns `503 MODERATION_UNAVAILABLE`. Private review is a separate submission through Campus issues.

See the roadmap for institutional pilot and release operations.
