# Security Specification for Lego Brick Tracker

## Data Invariants
1. A Lego set document must have a `userId` that matches the authenticated user.
2. A price history entry must belong to a set owned by the user.
3. Status must be either 'planned' or 'ordered'.
4. Priority must be 'low', 'medium', or 'high'.
5. Once a set is marked as 'ordered', its `orderedDate` and `orderedPriceHuf` should be set and immutable if possible (or at least strictly validated).

6. A planned list (`plannedLists/{token}`) is publicly readable by id only. Only its owner may list, create, update or delete it, `userId` and `createdAt` are pinned on update, and only the keys `userId`, `title`, `sets`, `createdAt` and `updatedAt` are allowed. Per-set contents are a client-side whitelist that never includes `userId`. Purchases (sets marked as ordered: day, price paid, quantity, official price) are published deliberately in a separate `purchases` list for BrickBudget, also as an explicit whitelist (`buildPlannedListPurchases`), so anyone holding the link can see what the owner paid.

7. User settings (`userSettings/{uid}`) are readable and writable only by that user. Only `priceSources` (a list of at most 15), `dealThreshold` (a whole number 1 to 90, LT.DEALS) and `updatedAt` are allowed; either of the first two may be missing.

8. `desktopStatus/{uid}` (the desktop app's heartbeat) is readable and writable only by that user, with only `lastSeenAt` and an optional `appVersion`.
9. `refreshRequests/{id}` (refreshes the website hands to the desktop app) are readable, listable, writable and deletable only by their owner. They are created as `pending` only, `userId` is pinned on update, and the shape (`kind`, at most 500 `setIds`, `status`, timestamps, a short `error`) is validated. They carry set ids only, never set data.

10. When `access/allowlist` exists, only signed-in accounts with a verified email in its `emails` list (lower case) pass `isSignedIn()`, and so every owner-only rule; any other Google account can still authenticate but reads and writes nothing. Without the doc, any account may use the app for its own data. No client can read or write `access/*` (default deny); it is edited in the Firebase console only. The public reads (registries, reservations, planned lists) do not depend on it.

11. `minifigCodes/{uid}/series/{seriesId}` (the Scanner's table of collectible minifigure box codes, LT.SCANNER.MAKE) is readable and writable only by that user, one document per series with a valid id, only `name`, `set`, `year`, `figures` (a list of at most 40) and `updatedAt`. It is kept per account, not shared, so no other account can change what a scan shows. Its contents are community data (le0pard/lego-scanner and littleGex/minifig-scanner, public GitHub files read by the server with fixed addresses, no key); the page adds a code only when both sources list it for the same figure and never removes one. No personal data is in it. The rules must be synced to the Firebase store by hand; until they are, the page says the account refused and uses the copy on the device.

## Local Store (desktop)

11. (Retired with the Electron app, CHROME.RETIRE: it kept each Google account's data in its own folder under `%APPDATA%\Brick Tracker\data\<google sub>\`, read and written only by its main process over origin-checked IPC. Nothing in the repository does that now.)
12. Local data is never served over HTTP to anything but this PC. The local service listens on 127.0.0.1 only (desktop-kit's host refuses any other address). The retired Electron app's own server, which answered `GET /api/planned-sets/:token` from local data, is gone.
13. (Retired with the Electron app's local store; its reducer and sync were removed in LT.FIRESTORE-QUOTA.FIX-9. The service's `lt-backup` keeps its own 7 daily backups.) The copy is a backup, so nothing from outside may empty it silently: remote removals are applied only from server snapshots (`fromCache === false`); a snapshot removing more than max(3, 10%) of the synced sets, or coming from another project or uid, is held until the user decides; an empty store is never written over a non-empty one; 7 daily backups are kept.
14. (Retired with the Electron app, CHROME.RETIRE: its Google Drive refresh token lived in `google-session.bin`, encrypted with Electron `safeStorage`, and its desktop-only Google sign-in is removed.) The website's Google sign-in is the only one now. Signing out forgets the token without revoking it, because Google's consent is per project: a revoke would also cut the other clients' access.

## Google Drive Mailbox

15. The Drive folder is the account's `appDataFolder`: only OAuth clients of this Google Cloud project, signed in as that account with `drive.appdata`, can see it, and that scope reaches nothing else in the user's Drive.
16. (The writer and the inbox, the Electron desktop's publisher and `applyOps`, are retired with the app, and `applyOps` is removed in LT.FIRESTORE-QUOTA.FIX-9; 16 to 19 say how they worked. The website's side, `DriveBackend` and `validateOpBatch`, stays.) Single writer: only the desktop writes `snapshot.json.gz`, `status.json`, `history-*.json.gz` and `reply-*.json`. Websites only create `ops-<ts>-<batchId>.json`. A website never reads another source of truth than the desktop's snapshot plus its own pending batches.
17. "On this PC only" there are no Firestore rules behind the data, so the desktop is the authority. Every batch is validated before it is applied (`validateOpBatch` in `lib/data/ops.ts`), mirroring the rules: a batch id of 8 to 64 safe characters, 1 to 200 ops and at most 512 KB; creates need an auto-id, a valid `setNumber` (`SET_NUMBER_RE`), a known status and priority and a name of at most 200 characters, under 200 KB; updates may touch only `SET_UPDATABLE_FIELDS` (never `updatedAt`, `userId` or `createdAt`); history rows need an auto-id, a date, numeric prices in both columns and at most 64 keys; price sources are a list of at most 15; refresh ops name 1 to 500 sets. `userId` is dropped from creates. Refused ops are reported back per op and never applied; the rest of the batch still applies.
18. Batches are idempotent: the snapshot names the batches applied, an ops file is deleted only after the snapshot naming it is published, and a batch id already applied is never applied again.
19. With Firebase, ops applied from Drive become ordinary local edits and are pushed to Firestore, where the rules check them again.

## Website Session (without Firebase)

20. The website's Google sign-in is a server-held session (`lib/session.ts`, routes in `lib/server-api.ts`). The page receives a one-time code from the Google Identity Services popup; the server exchanges it (`redirect_uri: 'postmessage'`), checks the ID token (issuer, `aud` equal to the client id, `exp` with 5 minutes of skew, a numeric `sub`, `email_verified`) and requires the `drive.appdata` grant and a refresh token.
21. The refresh token never reaches the page. It is sealed with AES-256-GCM (random 12-byte IV, 16-byte tag) under a key derived by HKDF-SHA256 from `SESSION_SECRET` (at least 32 characters, server-only), with a key id in the sealed value, so a cookie from another secret reads as signed out. The cookie is `__Host-bt_session`: `Secure`, `HttpOnly`, `SameSite=Strict`, `Path=/`, no `Domain`, 180 days. The page only ever gets short-lived Drive access tokens from `POST /api/session/token`.
22. CSRF: every session route requires `X-Requested-With: brick-tracker`, and anything but GET also the site's own `Origin`; they send no CORS headers, answer with `Cache-Control: no-store` and are rate-limited (30 a minute). `GOOGLE_CLIENT_SECRET` and `SESSION_SECRET` (and their other names in `lib/envSettings.ts`) never start with a prefix Vite copies into the page (`CLIENT_ENV_PREFIXES`; a test checks), so no build contains them. Sign-out clears the cookie without revoking the grant (see 14); a refused refresh (`invalid_grant`) clears it too.
23. The local lookup service's server (`lt-lookup`, `service/lookupService.ts`) registers no session routes (`webSession: false`), so a PC's local port never holds or reaches a Google session. (The retired Electron desktop build did the same and never carried a Google client id.)
24. A set's `theme` (its LEGO theme, LT.THEME-FILTER) is optional, owner-editable like `priority`, and when present a string of at most 60 characters (`isValidSet`; `theme` is also in the update rule's `hasOnly` list and in `SET_UPDATABLE_FIELDS`).
25. Deal percentages (LT.DEALS): a set's own `dealThreshold` is optional, owner-editable like `priority`, and either `null` (the set follows the global one) or a whole number from 1 to 90 (`isValidSet`, the update rule's `hasOnly` list, `SET_UPDATABLE_FIELDS`). The account's global one is `userSettings/{uid}.dealThreshold`, the same whole number from 1 to 90, owner-only like the price sources; each settings field is written on its own with a merge, so either may be missing.
26. A set's `setNumber` is owner-editable after the set was added (LT.SET-EDIT, the card's Edit form): it is in the update rule's `hasOnly` list and in `SET_UPDATABLE_FIELDS`, no longer create-only, and every write still passes `isValidSet` (a string of at most 20 characters), so a changed number is held to the same limit as a new one; the Drive backend's batches check it against `SET_NUMBER_RE` too (`checkSetFields` in `lib/data/ops.ts`). `userId`, `createdAt` and `id` stay fixed. The price history of the old number stays with the set's document.

## The "Dirty Dozen" Payloads (Rejected Cases)
1. Creating a set for another user (`userId` mismatch).
2. Updating a set's `userId` to steal it.
3. Injecting a massive string into `setNumber`.
4. Setting an invalid status like `stolen`.
5. Creating a price history entry for a set not owned by the user.
6. Updating `createdAt` timestamp after creation.
7. Deleting another user's set.
8. Listing all sets without a `userId` filter.
9. Writing a set with a 1MB string in `name`.
10. Spoofing `orderedDate` as a future date from the client (should use server timestamp or be after createdAt).
11. Setting priority to an invalid value.
12. Attempting to bypass rules by not providing `userId`.
13. With an allowlist in place, an account not on it (or with an unverified email) reading or writing its own sets, settings or requests.
14. Any client reading or writing `access/allowlist`, including an account on the list.
15. A Drive ops batch changing a set's `userId`, `createdAt` or `updatedAt`, or carrying an unknown status, an over-long name, more than 200 ops or more than 512 KB (refused per op, or whole).
16. A Drive ops batch replayed after it was applied (ignored by its batch id).
17. A cross-site page calling `/api/session/*` with the visitor's cookie (no `X-Requested-With`, or a foreign `Origin`: 403).
18. A session cookie sealed under another `SESSION_SECRET`, or tampered with (fails the GCM tag: signed out).
19. Writing a set whose `theme` is a number, or a string over 60 characters.
20. Writing a `dealThreshold` (on a set or in `userSettings`) that is 0, over 90, a fraction or a string, or any other user's `userSettings` doc.

## Tests
(To be implemented in `firestore.rules.test.ts` if needed, but here I'll focus on the rules first).
