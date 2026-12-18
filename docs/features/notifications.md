# Notifications

Status: Built. PRD: [5.9](../PRD.md#59-notifications). Spec: [8](../TECH_SPEC.md#8-security), [9](../TECH_SPEC.md#9-system-helper-api). Related: [system-helper.md](system-helper.md), [app-shell.md](app-shell.md), [input.md](input.md), [music-bubble.md](music-bubble.md), [settings.md](settings.md).

## Purpose

Shows a short message in the top right corner when an app that HomeBase runs, such as
PRDashboards, reports that a pull request was opened or merged,
a ticket moved or a CI run failed through [HomeBase](https://github.com/ATP-MiNTo/Homebase), and gives the background a small reaction. The app never calls
out: HomeBase calls a signed webhook on the helper, and the helper passes a cleaned copy of the
message to the page.

## Data model

Envelope fields the helper reads (HomeBase protocol 1, see its notifications protocol): `version`
(1), `id` (1 to 64 characters of letters, digits, `_`, `-`, equal to the `X-HomeBase-Message-Id`
header), `from` (a HomeBase app id matching `^[a-z0-9-]{1,32}$`, not `illusion`; the sender list is `from` in `homebase.json`, which HomeBase can only approve, and this code does not filter it), `to` (`illusion`), `type` (one of `pr.merged`, `ticket.moved`,
`pr.new`, `ci.failed`; the single constant `NOTICE_TYPES` in
[notice.ts](../../packages/schema/src/notice.ts)), `priority` (`low`, `normal`, `high` or `urgent`,
anything else becomes `normal`), `title` (required, cleaned, 120 characters), `body` (optional,
cleaned, 240 characters) and `createdAt` (an ISO date). `data` and every other field are ignored and
never forwarded.

A notice leaves the helper as one line: `{"id","from","type","priority","title","body","createdAt"}`, built
from known fields only. A line `{}` is the heartbeat.

Settings (saved, both default true): `notifications` (show the toast) and `notificationReactions`
(play the reaction). Runtime state (not saved): `notifyAvailable` (the helper has a HomeBase token)
and `notifyConnected` (the stream is open).

`homebase.json` at the repo root declares `notifications.accepts` (the four types),
`webhook` `/homebase/notify` and `from` `["*"]` (any app HomeBase runs; the owner can only approve or not, and narrows it by editing `from`).

## Code map

- [webhook-guard.ts](../../services/system-helper/src/notify/webhook-guard.ts): the pure header
  checks for the webhook. [webhook.ts](../../services/system-helper/src/notify/webhook.ts): the
  handler (rate limit, bounded body read, signature, envelope, dedupe, relay).
- [signature.ts](../../services/system-helper/src/notify/signature.ts): token shape, timestamp window
  and HMAC check. [envelope.ts](../../services/system-helper/src/notify/envelope.ts): the pure
  envelope validation. [dedupe.ts](../../services/system-helper/src/notify/dedupe.ts): the last 1000
  ids and the token bucket. [types.ts](../../services/system-helper/src/notify/types.ts): the clean
  notice and its line.
- [hub.ts](../../services/system-helper/src/notify/hub.ts): the notices to relay, with injected time.
  [handler.ts](../../services/system-helper/src/notify/handler.ts): `GET /api/notify` and
  `GET /api/notify/stream`. The two page routes are in
  [media/guard.ts](../../services/system-helper/src/media/guard.ts).
- [notice.ts](../../packages/schema/src/notice.ts): `NOTICE_TYPES`, priorities, length caps and `isAppId`,
  shared by the helper and the page. [text.ts](../../packages/schema/src/text.ts): `cleanText`, the
  one text cleaner, used by the helper (media and notices) and the page.
- [notify-stream.ts](../../apps/web/src/notify/notify-stream.ts),
  [notify-controller.ts](../../apps/web/src/notify/notify-controller.ts),
  [notice.ts](../../apps/web/src/notify/notice.ts) (strict line validator using `cleanText`),
  [reactions.ts](../../apps/web/src/notify/reactions.ts).
- [notice-toast.ts](../../apps/web/src/app/notice-toast.ts) and the `.notice` rules in
  [styles.css](../../apps/web/src/app/styles.css). The panel group is in
  [panel.ts](../../apps/web/src/app/panel.ts); it is hidden while `notifyAvailable` is false.

## Key flows

1. HomeBase posts `POST /homebase/notify`. The helper checks, in order: path (exactly this one; a
   sub-path is 404), Host (one header, loopback name and port; 403), method (POST only, 405 with
   `Allow: POST`), no query (400), the token (503 when `HOMEBASE_HUB_TOKEN` is not a 43 character
   base64url value), no `Origin` and no `Sec-Fetch-Site` (403, browsers cannot call it), content type
   `application/json` (415), no `Transfer-Encoding` and a `Content-Length` of 1 to 65536 (400, 411
   or 413), the rate limit (10 a second, burst 30; 429 with `Retry-After`), then it reads the body
   as raw bytes, never more than the length it said and within 2 s. Then the timestamp (digits, within
   300 s) and the HMAC-SHA256 signature of `timestamp.body` (401), and only then does it parse the
   JSON and validate the envelope (422). A message id seen before (the last 1000) is answered 200 and
   not relayed. Otherwise it answers 202 and hands the notice to the hub afterwards.
2. The hub keeps the last 20 notices. It relays a notice to the open stream at once, or keeps it for
   the next stream: a stream that connects first gets the buffered notices from the last 10
   minutes that no stream has had yet, then live ones. A notice whose `createdAt` is more than 10
   minutes old when it arrives is answered 202 (so it leaves HomeBase's inbox) and remembered for
   dedupe, but never shown. This is how messages HomeBase pushes on start are handled.
3. The page: `NotifyController` asks `GET /api/notify` once at start (4 s limit), and again when the
   tab becomes visible, at most every 30 s, while it is unavailable. It runs `GET /api/notify/stream`
   only while Show notifications is on, the helper is available and the tab is visible, and retries
   after 2, 4, 8 s up to 30 s. The helper's stream sends `{}` every 25 s; a new stream ends the
   previous one.
4. A notice: the toast shows the sender and the type label ("PR merged", "PR opened", "Ticket
   moved", "CI failed") on one line, then the title and the body. It stays 8 s, fades out over
   0.4 s and gives way to the next
   (up to 5 wait; the oldest is dropped). Click, Enter, Escape or the close button dismisses it.
   `ci.failed` has a red accent, `pr.merged` a green one. The toast itself is not a live region; a
   separate, always-present, visually hidden `role="status"` element (`.notice-live`) next to it
   gets "sender, label: title. body" (the body part only when there is one) through `textContent`
   for each notice, so screen readers announce it.
5. Reactions, when `notificationReactions` is on: `pr.merged` three presses 550 ms apart at
   (0.35, 0.5), (0.5, 0.5), (0.65, 0.5); `pr.new` one at (0.5, 0.5); `ticket.moved` one at
   (0.7, 0.4); `ci.failed` two 550 ms apart at (0.5, 0.5). They go through `pushNotice` into the same
   preallocated press queue as keys, with `markDirty` on each. One sequence at a time: a new notice
   cancels the presses the last one had left. No two presses are closer than 550 ms, across notices
   too: a sequence that starts sooner after the last press waits, and its other presses shift with it.
   Presses play only while the background moves, like keys.
6. The app run without HomeBase: no token, so `POST /homebase/notify` and the stream answer 503,
   `GET /api/notify` says `{"available":false}`, nothing runs on the page but the one availability
   check, and the Notifications section of the panel (and the separator after it) is hidden, so it
   also leaves the tab order. It is shown again when a later availability check says available (at
   start, or when the tab becomes visible again, at most every 30 s while unavailable). The panel
   follows the store field `notifyAvailable` only; hiding never changes the saved `notifications`
   setting. Status lines: "Off" (setting off), "Connected" (stream open), "Waiting for HomeBase"
   (otherwise). A HomeBase that has a token configured but is down cannot be detected, because
   HomeBase only pushes to the app: the section stays shown and reads "Waiting for HomeBase" or
   "Connected" as before.

## Outside calls

None from the app. The desktop app's Rust server (see [desktop-app.md](desktop-app.md)) answers the
same webhook with the same checks. HomeBase calls the helper, not the other way round. The helper makes no network
call and starts no process for notices. `HOMEBASE_HUB_TOKEN` is read once at start from the
environment, kept in memory only, and never logged, echoed, stored or sent.

## Rules and invariants

- Only `POST /homebase/notify` takes a body (at most 64 KiB, signed). Every page route stays
  bodyless. The webhook has its own checks and is not a page route; it never sends an
  `Access-Control-*` header.
- The signature is checked before the JSON is parsed. The comparison is constant-time on equal-length
  buffers. Nothing is logged: no titles, bodies or tokens.
- HomeBase cannot choose senders. The sender list is `from` in `homebase.json`, which the HomeBase
  owner can only approve or not; with `["*"]` any app HomeBase runs can notify Illusion. To narrow
  it, change `from` and approve again in HomeBase. The helper checks only that `from` is a valid app id
  other than `illusion`; the HMAC signature proves HomeBase delivered it. The page checks the same
  pattern and shows the sender in the toast.
- Title and body are cleaned (control and bidirectional characters removed) in the helper and again
  in the page, and are set with `textContent` only.
- Bounded everywhere: 1000 ids, 20 buffered notices, 20 pending stream lines, 5 queued toasts,
  64 KiB body, 1024 character stream lines. Heartbeat timer only while a stream is open. A slow
  socket queues up to 20 lines and drops the oldest beyond that; it never drops silently below that.
- One stream at a time. Nothing runs in the frame loop; the toast and reactions use timers, and the
  reaction presses fit the flash rule (presses are at least 550 ms apart, also across
  notices, which is under 2 flashes a second, and the next sequence cancels the rest).
- Test hooks exist only in the e2e build.

## Tests

Planned (not written; deferred by the owner): guard tests in order (sub-path 404, two Host headers,
wrong Host, GET, OPTIONS, query, token missing, `Origin`, `Sec-Fetch-Site`, wrong content type,
`Transfer-Encoding`, missing, non-digit, zero and oversize `Content-Length`); rate limit; short and
long body; read timeout with a fake slow request; timestamp window; signature (wrong, short, upper
case hex, tampered body, wrong token); envelope validation (each field, id header mismatch, `data`
dropped, caps, control characters); dedupe ring (1000 then forgotten); hub (older than 10 minutes
accepted but not shown, replay once, buffer of 20, injected clock); stream (one at a time,
heartbeat, backpressure queue and drop of the oldest beyond 20, cleanup on close and server close);
no `Access-Control-*` on any answer; page line parser (long line, unknown fields, heartbeat); the
controller (availability, visibility, backoff); the toast (queue of 5, 8 s, dismissal); reaction
plans and cancellation; settings fallback for `notifications` and `notificationReactions`;
Playwright with a fake helper (toast text through `textContent`, status lines, collapse inert,
the section hidden while `GET /api/notify` says unavailable and shown when it says available).

## Known gaps and decisions

- HomeBase asks the owner to approve the app again because `notifications` is part of the manifest
  (accepted types, webhook path and `from`); until then the app receives nothing.
- Decision: the token check comes right after the path, Host, method and query checks, so an app run
  without HomeBase answers 503 to everything else and reveals nothing more.
- Decision: `NOTICE_TYPES` lives in `packages/schema` and the helper imports it by relative path,
  because the helper is not a workspace dependent of the package.
- Decision: a notice is relayed once per stream session; if the page is hidden (no stream) it stays
  in the 20 notice buffer and shows when the tab returns, if it is not older than 10 minutes.
- Not verified on macOS or Windows (Linux build session); nothing here is platform specific.
