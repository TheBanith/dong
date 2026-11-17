# Seamless Invite Flow — Report

**Status:** built, tested, committed. Not deployed (deployment is the parent step, per the established pattern).
**Base:** HEAD `a5cdb7d` (post-R5-rollback; Direction A + the three fixes).

## The problem (verified in code)

A logged-out invitee who clicked «قبول دعوت» got a 401 rendered as
«برای قبول دعوت ابتدا وارد شوید، سپس دوباره روی لینک دعوت کلیک کنید» — the
invitation did not survive registration/login, so the invitee had to go back
to the email and re-click the link. The invitation email body even instructed
exactly that («اگر حساب دنگ ندارید، ابتدا ثبت‌نام کنید و سپس روی همین لینک کلیک کنید»).

## The flow as built

`/accept-invite?token=…` is now a state machine (`AcceptInviteForm`):

1. **Preview first.** On mount it calls the new preview endpoint (below). The
   token is *never* consumed by previewing. Invalid / used / expired tokens
   show the standard localized error (`TOKEN_INVALID` / `TOKEN_USED` /
   `TOKEN_EXPIRED`) immediately, with a reload-retry button.
2. **Auth probe** via `GET /api/v1/me`:
   - **Logged out → welcoming state** (not an error): «شما به گروه «…» دعوت شده‌اید»
     with the real group name, plus two doors —
     primary «ساخت حساب و پیوستن» → `/register?invite=…&email=<invited email>`
     (email pre-filled, editable — acceptance still does not require the
     account email to match the invited email), and
     secondary «حساب دارم — ورود» → `/login?next=/accept-invite?token=…`.
   - **Logged in → auto-join.** Acceptance is attempted automatically, no
     click: «در حال پیوستن به گروه…» → success «عضو گروه شدید» + «ورود به گروه»
     link. `ALREADY_MEMBER` → the friendly «شما از قبل عضو این گروه هستید.» +
     group link (group id comes from the preview). A vanished session (401
     mid-flow) falls back to the two doors. Any other failure lands on an
     error card whose button is the manual «قبول دعوت» retry. A `TOKEN_USED`
     response is first probed against `GET /api/v1/groups/{id}` — if the
     group opens, it was our own earlier attempt (second tab / double
     submit) and is reported as joined.
   - The logged-in direct-click path (invitee already has an account and is
     logged in when the email arrives) ends exactly where it did before —
     member of the group, same `member_id` claim (GRP-5 semantics, TTL and
     permissions untouched).

## How the invite survives the auth round-trip

Registration is two-step (request → email link → complete), so the carry
mechanism is layered, server-side first:

1. **Server-side (primary).** `POST /api/v1/auth/register/request` accepts an
   optional `invite_token` (`registerRequestSchema`, ≤512 chars, opaque
   carry-through). `requestRegistration(email, { inviteToken })` appends
   `&invite=…` to the completion link inside the registration email. The
   response is unchanged (anti-enumeration intact). `/register/complete`
   reads the `invite` parameter and, on success, `RegisterCompleteForm`
   redirects to `/accept-invite?token=…` instead of `/app`. Because the
   token rides inside the emailed link itself, this path even survives a
   device switch.
2. **Login `next` parameter.** `/login?next=…` is honoured after login only
   through `safeRelativeNext` (`src/lib/safe-next.ts`): the value must start
   with exactly one `/` and contain no backslashes or whitespace/control
   characters — `//host`, `/\host`, absolute URLs and scheme tricks are
   rejected and fall back to `/app`.
3. **Browser fallback.** `src/lib/pending-invite.ts` remembers the token in
   `localStorage` (set by the accept page after a successful preview and by
   the register form when started from an invite), stamped with the time and
   ignored after the 7-day invitation TTL. `RegisterCompleteForm` and
   `LoginForm` consult it when no link/`next` parameter is present, and it
   is cleared on use, on successful join / already-member, and when its
   token turns out dead — so it cannot hijack an unrelated later login.

**Graceful degradation:** if registration is completed with no invite
context at all (email opened elsewhere, link parameter stripped), the user
lands in `/app` exactly as before, and the original invitation link still
works when clicked while logged in. Nothing about that path changed.

## Endpoints added

- `GET /api/v1/invitations/preview?token=…` — public, token-as-credential
  (one-time, 7-day TTL; same posture as the accept endpoint). Returns
  `{ group_id, group_name, email }` for a valid token; standard error shape
  otherwise. Backed by `previewInvitation()` in `modules/members/service.ts`
  and a new non-consuming `findInvitation()` in `modules/members/invitations.ts`
  that classifies errors exactly like `consumeInvitation()`. Runs on the
  privileged transaction path, like acceptance. No rate limit was added,
  matching the accept endpoint's existing posture (the token is a 256-bit
  credential).

Changed endpoints: `POST /api/v1/auth/register/request` (optional
`invite_token` in, identical response out).

## Email copy

`emails.invite.body` rewritten — the "register first, then click again"
instruction is gone; the new body says the invitee joins by clicking the
link and, if they have no Dong account, creates one on the way. `{group}`
and `{link}` placeholders and the subject are unchanged. New UI strings
under `invite.*` (`invitedTo`, `welcomeHint`, `createAndJoin`, `haveAccount`,
`joining`, `joined`, `openGroup`); obsolete `invite.needLogin` / `invite.hint`
/ `invite.accepted` removed (no remaining references).

## Files

- `src/app/api/v1/invitations/preview/route.ts` (new)
- `src/modules/members/invitations.ts` (`findInvitation`), `src/modules/members/service.ts` (`previewInvitation`)
- `src/modules/auth/validation.ts` (`invite_token`), `src/modules/auth/service.ts` (link carry), `src/app/api/v1/auth/register/request/route.ts` (pass-through)
- `src/lib/safe-next.ts`, `src/lib/pending-invite.ts` (new)
- `src/components/groups/AcceptInviteForm.tsx` (rewritten state machine)
- `src/app/login/page.tsx` + `src/components/auth/LoginForm.tsx` (`next` support)
- `src/app/register/page.tsx` + `src/components/auth/RegisterRequestForm.tsx` (invite + email prefill)
- `src/app/register/complete/page.tsx` + `src/components/auth/RegisterCompleteForm.tsx` (return-to-invite)
- `src/i18n/fa.json` (email copy + invite strings)

No finance changes; no changes to invitation TTL, permissions or claim
semantics; R1 tokens + UI primitives only.

## Tests

**Vitest: 330 passed / 1 skipped** (baseline 309/1 → +21):

- `tests/unit/safe-next.test.ts` (new, 6 tests) — relative paths and the
  accept-invite path accepted; null/empty, absolute and protocol-relative
  URLs, backslash tricks, scheme tricks and whitespace-bearing values
  rejected.
- `tests/unit/pending-invite.test.ts` (new, 4 tests) — serialize/parse
  round-trip, TTL boundary accepted, stale entries rejected, malformed or
  wrong-shaped storage rejected.
- `tests/integration/invite-flow.test.ts` (new, 11 tests) — preview service:
  valid token returns group id/name/email and never consumes (accept
  afterwards still claims the same `member_id`); unknown → `TOKEN_INVALID`;
  used → `TOKEN_USED`; expired (FixedClock past the 7-day TTL) →
  `TOKEN_EXPIRED`. Preview route: 200 + payload; invalid token → 400
  standard error shape; missing token → 400 `VALIDATION_FAILED`.
  Propagation: service embeds `&invite=…` in the completion link only when
  supplied; route does the same end-to-end; an over-long `invite_token`
  (>512) → 400 `VALIDATION_FAILED`.

**Playwright: 10 passed / 1 skipped** (baseline 9/1 → +1 scenario):

- **Scenario 2 (changed):** user B's claim no longer clicks «قبول دعوت» —
  landing on the link while logged in auto-joins; asserts «عضو گروه شدید».
  All later assertions unchanged.
- **Scenario 11 (new):** owner invites two more guests. Part 1 — a fresh
  logged-out context (own `x-forwarded-for`, so register/request gets a
  fresh 3/hour bucket) sees the group-named welcome and both CTAs, takes
  «ساخت حساب و پیوستن», finds the invited email pre-filled, requests the
  link, follows the emailed completion link (asserted to carry `invite=`),
  completes registration, lands back on the invite, is auto-joined, and
  enters the group via «ورود به گروه». Part 2 — a logged-out context takes
  «حساب دارم — ورود», logs in as user B, is returned to the invite via
  `next`, and sees the already-member state with the group link.
- New harness helper `latestOutboxLinkPath(email, marker)` in
  `tests/e2e/db.ts` (extracts path+query of an emailed link). Scenario 8
  remains skipped (receipt scan deferred); mobile spec unchanged.

Typecheck and lint are clean; the production build (chained in
`test:e2e`) succeeds, with `/login` and `/register` now dynamic (ƒ) as
expected from their search-param reads.

## Left open

Nothing functional. Deployment is the parent step. One judgement call to
note: the preview endpoint intentionally returns the invited email to the
token holder — that is the person the invitation email was addressed to,
and the token is the credential; no other data is exposed.

## Deployment addendum (2026-11-17)

Commit `b4d99b0` deployed to production (https://dong.cestmoi.ir) via
rsync over the Tailscale SSH route (`.env`, `node_modules`, `backups`
excluded; server `.env` untouched) and `scripts/deploy.sh`, which ended
with `== deploy OK ==`: all migrations applied (no new migrations in
this release), app + worker containers recreated, server-side smoke
tests passed (HTTP → 308 redirect; HTTPS `/api/health` ok).
Independent verification from outside: homepage → HTTP 200;
`/api/health` → `{"status":"ok","db":"up"}`; and the new endpoint
behaves — `GET /api/v1/invitations/preview?token=invalid-token-for-check`
→ HTTP 400 with the standard error shape
(`{"error":{"code":"TOKEN_INVALID",…}}`), not a 404/500. This release
adds the invitations-preview API route and changes register/request
handling; no env changes were involved.
