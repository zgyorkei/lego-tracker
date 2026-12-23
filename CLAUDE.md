# CLAUDE.md

Guidance for agents working in this repo. Prefer the facts here over re-deriving
them: several are non-obvious and easy to get wrong.

## Writing style

- Do **not** use em-dash characters (U+2014) anywhere in code, comments, or docs. Use a regular hyphen.

## Commands

```bash
npm run dev        # Express + Vite middleware, port 3000
npm run build      # client build -> dist/
npm run typecheck  # tsc --noEmit, strict mode
npm run lint       # eslint
npm test           # vitest run
npm run format     # prettier --write .  (format:check is the CI variant)
```

CI (`.github/workflows/ci.yml`) gates typecheck, lint, format:check, test and
build, plus `npm --prefix service ci` (no browser download). Run
`npm run format` before committing. `docs/`, `scripts/` and `*.md` are
ignored by Prettier (`.prettierignore`).
`endOfLine` is `auto` because Windows checkouts here are CRLF (`core.autocrlf`)
and CI's are LF; do not change it to `lf`. The one-time format pass is listed
in `.git-blame-ignore-revs` (GitHub applies it; locally run
`git config blame.ignoreRevsFile .git-blame-ignore-revs`).

## Architecture

**Two entry points, one route module.** `lib/server-api.ts` exports
`registerApiRoutes(app)`, called by both `server.ts` (local dev, adds Vite
middleware) and `api/index.ts` (Vercel serverless). Add routes only in
`lib/server-api.ts` or the two environments drift apart. Both import with an
explicit `.js` extension, which Vercel's ESM resolution requires.

**No backend database access.** There is no Firebase Admin SDK. The Express
layer never touches Firestore and never verifies an ID token for data
access, so *all* Firestore authorisation lives in `firestore.rules`. Treat
that file as security-critical. (The session routes read the ID token Google
returns from its own token endpoint, only to name the account; see below.)

**Client data goes through `src/data/`.** `useSets` and `usePriceSources` talk
to a `DataBackend` (`createFirestoreBackend(uid)` on the website,
`createLocalBackend` on the desktop, memoised in `App`), and the signed-in
user comes from a `SessionProvider` (`firebaseSession`, `desktopSession`)
through `useSession` as an `AuthUser`, never Firebase's
`User`. `useSession`'s user is `undefined` until the session is restored, then
the user or `null`; `useSets` stays `loading` until then, which
`usePlannedList`'s ready gate depends on. Registries, the planned list and the
desktop hand-off still use Firestore directly through `getDb()`. Firebase
starts lazily (`getDb()` / `getFirebaseAuth()` in `src/lib/firebase.ts`), so
importing a module never throws when no project is configured. This is the
seam the local-storage plan builds on. `getDb()` opens Firestore through
desktop-kit's `openFirestore` (`desktop-kit/sync`): the website and the phone
keep its offline copy on disk (IndexedDB, all tabs), the desktop's page keeps
memory only (`offlineCacheFor`, `src/lib/offlineCopy.ts`), because its own
local copy is its offline store and a second persistent write queue beside
the push queue would send an edit twice.

**Retired (CHROME.RETIRE): the Electron desktop app.** `desktop/` is gone, so
the paragraphs below that describe its main process (the local-first store and
its `store` IPC bridge, the Drive publisher and inbox in `desktop/src/drive/`,
the Google session, the setup window, the packaging) say how it worked up to
that commit; read them in git history with the code. The page code that still
reads the bridge is dead (always false). The Google session's refresh token,
kept with `safeStorage`, went with the app: no file or key store on the PC
holds a Google token now (the website's session keeps its own only sealed in
the browser's cookie, see "The website reads the desktop's copy" below).

**The desktop app was local-first** (local-storage plan, Phases 2-3): it read
and writes its copy in `<userData>/data/<googleSub>/` through `LocalBackend`
and the `store` IPC bridge (`lib/data/storeBridge.ts`, `desktop/src/store/`),
and `src/data/firestoreSync.ts` keeps that copy and Firestore in step (pull
live, push `planPush` with a few writes in flight, `ackPush` back). The
website uses `FirestoreBackend` or `DriveBackend` (see "The website reads
the desktop's copy" below). The reducer
`lib/data/store.ts` holds the rules: field-level dirty tracking (an unsynced
local edit wins per field), deletes win both ways, creates use Firestore-style
ids and wait for a server snapshot, history waits for its set, `userId` is
never stored (the pusher writes the uid); removals only from server-confirmed
snapshots, and a snapshot that would remove more than max(3, 10%) of the
synced sets, empty the copy, or come from another project, database or
account is held (asked about in StorageStatus) with nothing pushed meanwhile.
A cached snapshot never makes or lifts a hold, except that a new source's
cached one holds as unconfirmed: "start again" from a source waits until its
server has answered (a mistyped database never does). `LocalStore`
never writes a copy that shows no sets over one that does unless the user
emptied it (deleted the last sets, in the app or by a Drive batch, or
answered "delete"; deletes awaiting Firestore's confirmation count as gone),
keeps 7 daily backups, and
checks local changes against the rules' shapes (a create needs `name`).
`LocalBackend` holds the set list back until the copy is real, which
`usePlannedList`'s ready gate relies on. Firebase problems are classified in
`src/lib/dataHealth.ts` (offline is a pill, the rest a `DataStatusBanner`);
on the desktop an allowlist refusal is a health state, not a sign-out.
Firestore 12 reports a missing database only as a logged warning and then
looks offline, so `src/lib/firestoreLog.ts` (`onLog`) turns it into that
health state, and into a `useSets` error on the website. With the
desktop's memory cache a plain `getDocs` answers from the (empty) cache when it thinks
it is offline, so what the sync copies (history, backups) is read with
`getDocsFromServer`. Local
data is never served over HTTP, the IPC answers only the app's own page, and
nothing the page sends becomes a path (`isGoogleSub`, `isValidDocId`). The
one exception is read-only: `GET /api/planned-sets/:token` asks
`ApiOptions.localPlannedList` (the copy's own list, or the Firestore list by
its backed-up token) before Firestore.
`SET_UPDATABLE_FIELDS` (`lib/data/setFields.ts`) must match the sets update
rule; its test reads `firestore.rules`.

**The desktop has two storage modes** (Phase 4, `storage.mode` in
`app-config.json`): "On this PC only" (`local`) and "Firebase + a copy on
this PC" (`both`, also what a config without the choice means). `firebase`
is null without a project and `publicAppUrl` optional on this PC only;
`usesFirebase()` / `desktopMode` decide, so `firebaseConfig` is null in
local mode even with a project kept for switching back, and `main.ts` sets
`VITE_FIREBASE_*` only when it is used. 'both' without a project runs local
with the `not-configured` banner. Local mode: `desktopSession` signs in with
the same system-browser Google flow but no Firebase (the ID token's `sub` is
uid and folder); `createLocalBackend(..., { localOnly: true })` treats the
copy as the whole truth (capabilities off for registries, the public list
and refresh requests); `usePlannedList` keeps the list's token in the copy
and the desktop serves it on its own address; the 4AM run happens locally;
nothing touches Firestore (`firebaseUser` is null). Switching to `both`
asks before uploading: a copy with sets that was never in the signed-in
source (kept on this PC only, or from another project) is held, and
`uploadHeld` ("Upload N sets") makes every set unconfirmed so `planPush`
creates it, history after its set in `writeBatch` chunks. Dev runs can use
`BRICK_TRACKER_USER_DATA` / `BRICK_TRACKER_PORT` for a separate profile
beside the installed app (ignored when packaged).

**The Google Drive mailbox** (Phase 5, `storage.drive`): the phone and
website reach this PC's copy through the account's Drive app-data folder
(`drive.appdata`, one Cloud project holds the Desktop and Web clients and
they share the folder). Layout and single-writer rule in
`lib/drive/layout.ts`: only the desktop writes `snapshot.json.gz`,
`status.json`, `history-*.json.gz` and `reply-*.json`; websites only create
`ops-<ts>-<batchId>.json`. `desktop/src/drive/` (main process only):
`publisher.ts` publishes (snapshot at most every 10 s, heartbeat 2 min,
history files one at a time when changed; pauses while another PC's
heartbeat is fresh; republishes a wiped folder), `inbox.ts` polls every 15 s
and applies each batch through `validateOpBatch` / `applyOps`
(`lib/data/ops.ts`, the rules' shapes and caps, refusals reported per op in
the snapshot), names it in the snapshot, then deletes the file (idempotent
by `batchId`, kept in `<sub>/drive.json`). Refresh ops reach the page as a
`useDesktopWorker` channel sharing one run queue with the Firestore
requests; replies go back as files. The desktop's Google session
(`googleSession.ts`) is retired with the Electron app (CHROME.RETIRE), so
no file or key store on the PC keeps a refresh token now. With Drive on, it
used to ask for offline access and keep the refresh token with `safeStorage`
in `google-session.bin`; Drive access tokens never left main, and the page got
only ID tokens (it signed in to Firebase from one when Firebase had no
session). Signing out forgot the token and **never revoked it**: Google
ties consent to the project, so a revoke would cut every client's access
(the website's, other PCs').

**The website reads the desktop's copy through Drive** (Phase 6), with or
without Firebase. Its Google sign-in is a server-held session
(`lib/session.ts`, `registerSessionRoutes` in `lib/server-api.ts`): the GIS
code popup (`src/data/googleWebSession.ts`), the code exchanged by the server
(`redirect_uri: 'postmessage'`), the refresh token sealed (AES-256-GCM, HKDF
from `SESSION_SECRET`) in the `__Host-bt_session` cookie; the page only gets
short-lived access tokens from `/api/session/token`. 403 `drive-scope` when
Drive was not ticked, 409 `needs-consent` without a refresh token (the next
click asks with `prompt=consent`; a second popup without a click would be
blocked). `src/data/driveBackend.ts` polls while visible, overlays its own
pending batches on the snapshot (`driveOverlay.ts`, pure), keeps an outbox in
localStorage (`bt.drive.outbox.<sub>`), flushes 1 s after the last change or
when hidden, loads history lazily and reports refusals once per batch; it
never seeds price sources. `chooseDataSource` (`src/lib/dataSource.ts`)
picks `firestore`, `drive` or `local` from what is configured, the
per-device preference (`brickTrackerDataSource`: auto, firebase, desktop) and
Firestore's health: in Auto a classified Firestore failure switches to Drive
when a Drive session exists, else the banner's "Use my desktop's copy" is
the sign-in click; `probeFirestore` every 5 min offers "Switch back".

**The 04:00 refresh also runs as a local service** (`service/`, CHROME.LT.REFRESH):
`lt-prices`, a leased desktop-kit service (`service/prices.mjs`, registered
once per machine with `desktop-kit-service services add`), runs on the
machine holding lego-tracker's lease (the mini PC when the laptop is off).
It is its own npm package (desktop-kit from `vendor/desktop-kit-0.2.1.tgz`,
packed from desktop-kit v0.2.1 (its release/v0.2.1 branch: the 4-minute heartbeat of
0f22529 plus the slower lease, below), and playwright-core), so Playwright never
reaches the Vercel install; the root typecheck and tests cover it, CI
installs it first. It reads shops with `desktop-kit/scraper` (Playwright over
its pipe; Playwright's Chromium, then the installed Edge, then Chrome; en-US,
off-screen, person-paced) through `service/kitScraper.ts`, the same recipes
and helpers as `desktop/src/scraper/engine.ts`, and prices through
`batchMarketPrices` (`lib/server-api.ts`). Firestore is a service account
over REST (`service/firestoreRest.ts`; the kit reads the key, this code only
gets tokens): the one `BRICK_TRACKER_FIRESTORE_KEY_FILE` names (with
`BRICK_TRACKER_FIRESTORE_DATABASE`, so a PC on lease solo needs only those),
else the lease's entry for the app, both through `service/firestoreTarget.ts`
(see the backup service below), so it writes what the clients write
(`priceRefreshWrites`, `src/lib/priceRefresh.ts`) and claims the day's
`refreshRequests/daily-<uid>-<day>` first, which keeps a desktop app still
signed in from running the day again. The account is `BRICK_TRACKER_UID`, else
the one the website named (POST `/account`, kept at `localService/lego-tracker`,
which no client rule reaches); the job keeps the account it read in memory for
30 minutes (`ACCOUNT_CACHE_MS`, `service/refresh.ts`), so the 4-minute heartbeat
and the idle `/status` polls do not read that doc each time (Firestore's free
50,000 reads a day), while a run and POST `/account` always read afresh. A request
(a website refresh or a card's, or a desktop app's 04:00 one) reads only the sets it
names (LT.FIRESTORE-QUOTA.FIX-5, `loadAccountData(uid, only)` in `service/refresh.ts`):
one `get` of `sets/<id>` each (ids deduped and checked with `isValidDocId`, five at a
time), kept only when its `userId` is the account's, because the service account is
not held to the rules and that check is the authorisation; an id that does not exist
is skipped, not a failure. The daily run and Refresh now still read all the account's
sets with one query. The website shows it (`useRefreshService`,
`ServiceRefreshPanel`): the progress of a run under way ("Refreshing prices:
12 of 64") or the last run and how it went, with Refresh now on the lease
holder. The panel never names the PC that ran or runs the refresh (the user:
the machine is irrelevant); `ServiceLastRun.machine` and
`ServiceRefreshStatus.machine` stay in the service's own data but no page text
reads them (`ServiceRefreshPanel.test.ts` asserts it). `npm run test:service-browser` runs
the scraper on fixture pages on 127.0.0.1 with a real browser (not in CI);
`service/scripts/try-scrape.ts` tries one browser on a live shop by hand.
**The lease it runs under is slow on purpose** (LT.FIRESTORE-QUOTA.FIX-10, desktop-kit
v0.2.1): the kit's shared Firestore lease (`leases/lego-tracker`) is renewed every 5
minutes and held for 15 (`LEASE_RENEW_MS`, `LEASE_TTL_MS` in the kit's
`src/service/lease-firestore.ts`), where it was 1 and 3 minutes, which cost every PC
where `lt-prices` is on 1,440 reads a day and the holder 1,440 writes of Firestore's
free 50,000 and 20,000. The host holds one lease object for every app it runs, so
these are the kit's defaults for SmakMal and BrickBudget too (no per-app override;
`ttlMs` and `renewMs` exist on `firestoreLease` but the host does not pass them), and
a PC has them only once its vendored build is v0.2.1 or later. The price is a slower
hand-over, all of it fail-closed: a dead holder is replaced up to 15 minutes and 15
seconds after its last renewal (the 04:00 job stays due for the whole day and is
marked only by the machine that claimed it, so a holder lost just before 04:00 delays
the run by up to that long and never loses it; the kit's `serviceLease.test.ts`
holds it), a holder that is not the preferred PC sees the preferred PC's ask up to 5
minutes later (an ask counts for 15 minutes), and when Firestore is out or its quota
is used up the host stops the leased services about 14 minutes 45 seconds after the
last renewal, not 2 minutes 45 seconds. Never put the lease back to a minute: each
look is a read and each renewal a write.

**On the website the lookups follow "service up", not Electron**
(CHROME.LT.LOOKUP): `lt-lookup` (`service/lookup.mjs`, a *local* service, so
it runs on every PC where it is on) serves only `/api/lego`,
`/api/minifigures`, `/api/batch-images`, `/api/prices` and `/api/prices-batch`
from `registerApiRoutes` with the kit scraper (`service/lookupService.ts`).
`src/lib/platform.ts` keeps `localBrowser()` ('desktop', 'service' or null;
`useLocalBrowser` health-checks every minute while visible) and
`lookupFetch`, which sends those routes to the service while it is up and
falls back to the website's route on the host's own "No such service" /
"Service not running" or no answer; the scraper's `scraperUnavailable` 503
passes through. With the service up the page reads shops itself instead of
handing the refresh to a desktop app, and says "local browser" not Gemini.
Teaching (CHROME.LT.TEACH) goes the same way but never to the website
(`localBrowserUrl`): lt-lookup also serves `/api/teach-source`, with Gemini
from the `GEMINI_API_KEY` environment variable of the service (set by the
user on the PC; no key store), and `GET /teach` says only whether it is set.
Without it the Teach panel shows a note, never a key field.

**Routing is hand-rolled** in `src/main.tsx` by matching `window.location.pathname`.
There is no router library. `App` and `RegistryView` are lazy-loaded and mutually
exclusive.

## Gotchas

- **Tailwind v4, CSS-first.** Theme tokens live in `src/index.css` under
  `@theme`, with per-theme overrides keyed off `html[data-theme="..."]`. There is
  no `tailwind.config.js` and adding one is not the right fix for anything.
- **`GEMINI_API_KEY` is server-only.** Never reference it from `src/`. An
  `x-gemini-api-key` request header used to be honoured; it was removed on
  purpose, since it let a caller make the server use an arbitrary credential.
- **The API is unauthenticated** (single-user app) and several routes spend
  Gemini quota. Protection is the per-IP `rateLimit` middleware in
  `lib/server-api.ts`. On Vercel each instance has its own memory, so the limit
  is per-instance and best-effort by design.
- **Outbound fetches of user-supplied URLs must go through
  `assertSafeOutboundUrl`** and pass `maxRedirects: 0`. Price sources are
  user-configurable, so a host allowlist is not viable there; the image proxy
  does use an allowlist (`isAllowedImageUrl`).
- **Caller-supplied arrays are capped** (`MAX_SET_NUMBERS`, `MAX_SOURCES`) and
  fanned out through `mapWithConcurrency`. Do not reintroduce a bare
  `Promise.all` over a request-body array.
- **Price history stores two columns per source:** `<id>Price` in the source's
  own currency and `<id>PriceHuf` normalised to HUF. Only the HUF column is
  comparable across sources, so the chart reads that one. If you add a writer,
  write both (and the Clubcard pair, through `priceHistoryColumns`).
- **`marketPrices` is a mixed map.** It holds per-source `PriceQuote` objects
  alongside `exchangeRate` (number) and `error` (boolean). Narrow with
  `isPriceQuote` from `src/types.ts` rather than indexing and casting.
- **`getMockSets()` seeds Demo Mode from `localStorage.cachedSets`**, which also
  holds the signed-in user's real sets. `firebaseSession.signOut`
  (`src/data/firebaseSession.ts`) and `googleWebSession.signOut` (which also
  drops the Drive outbox and snapshot caches through `onWebSignOut`) clear
  that key; keep it that way or the next person on the machine sees the
  previous user's collection pre-login. `firebaseSession.signOut` also
  removes Firestore's offline copy on disk (`signOutClearingOfflineCopy`),
  but only once Firestore has confirmed every edit: with edits still unsent
  after 3 s (offline) the copy stays, and the SDK sends them at that
  account's next sign-in here. Never clear it without that wait.
- **`addedAt` is when a set joined the collection.** Written on create only
  (a create-only field, like `createdAt`, so no rules change); sort by
  `addedAt ?? createdAt` (`src/lib/sortSets.ts`). It exists because the
  rules pin `createdAt` to `request.time`, so a set uploaded from a local copy
  would otherwise lose its date added. Keep it on every create path
  (`FirestoreBackend.addSet`, the store reducer, Drive ops).
- **The price-history chart reads from a copy, then only new rows**
  (LT.FIRESTORE-QUOTA.FIX-7, `src/lib/priceHistoryCache.ts`). Opening a card's
  chart used to read the whole `priceHistory` subcollection each time (about 150
  reads a set). `FirestoreBackend.getPriceHistory` now goes through
  `priceHistoryCache.read`: the first open reads everything (`orderBy('date')`),
  keeps it in IndexedDB (memory when that is unavailable) under `uid/setId`, and
  later opens read `orderBy('createdAt') startAt(newest cached createdAt)` and
  merge by id (the cursor is inclusive, so a quiet day costs one read and a row
  sharing the newest time is not missed). Rows are create-only with the server's
  `createdAt`, the same rule `service/backupService.ts` relies on, so both
  orderings are single fields that Firestore indexes by itself and
  `firestore.rules` is unchanged. Only a server-confirmed, settled snapshot is
  remembered (`fetchedRows`: not `fromCache`, not `hasPendingWrites`). A copy over
  7 days old (`FULL_REREAD_MS`) is read in full again, which catches a row deleted
  in the console or one with no `createdAt`. `firebaseSession.signOut` and
  `googleWebSession.signOut` clear every account's copy (awaited, never rejects,
  capped at 2 s, and a read in flight cannot write after the clear), together
  with `cachedSets`. Never add a writer of history rows that sets its own
  `createdAt` in the past, or the incremental read will miss it until the next
  full read. `DriveBackend` and `LocalBackend` keep their own history.
  `scripts/price-history-cache-check.cjs` checks the IndexedDB adapter in Edge
  (not in CI).
- **Website session settings:** `VITE_GOOGLE_CLIENT_ID` (one setting, read
  by the page and the server), and server-only `GOOGLE_CLIENT_SECRET` and
  `SESSION_SECRET` (32+ characters; changing it signs everyone out). Never
  give the last two a `VITE_` prefix. Each also has other accepted names
  (`ENV_NAMES` in `lib/envSettings.ts`, first set wins; the user's Vercel
  uses `NEW_GOOGLE_CLIENT_CONFIG`, `GOOGLE_CLIENT_CONFIG` and
  `SESSION_CONFIG_2`). Vite's `envPrefix` is `CLIENT_ENV_PREFIXES`, so
  anything starting `NEW_GOOGLE_CLIENT_CONFIG` reaches the page too; never
  give a secret such a name. `sessionConfig` wants all three or
  treats the session as not set up (503). The session routes keep
  `X-Requested-With: brick-tracker` plus own-`Origin` checks, no CORS
  headers and `no-store`; do not loosen them. The desktop passes
  `webSession: false`, and `googleClientId` is null in a desktop build.
- **Sign-in can be limited to listed accounts.** `isSignedIn()` in
  `firestore.rules` also requires `isAllowedUser()`: when the
  `access/allowlist` doc exists (console-only, `emails` in lower case), other
  Google accounts authenticate but reach no data. Every owner-only rule must
  keep going through `isSignedIn()`/`isOwner()`, never `request.auth` alone.
  `firebaseSession.hasAccess` (`src/data/firebaseSession.ts`) probes the user's own `userSettings`
  doc so the app can sign a refused account out with a message.
- **Registry docs are world-readable** (`allow get: if true`) because the share
  link is the feature. `GiftRegistryDialog` therefore writes an explicit field
  whitelist, not `{...set}`. Never spread a whole `LegoSet` into a registry doc:
  it leaks `userId` and the owner's purchase prices.
- **Planned lists (`plannedLists/{token}`) are world-readable too**, and are
  how `GET /api/planned-sets/:token` gets data without an Admin SDK: the
  client (`usePlannedList`) writes a snapshot via `buildPlannedListSets` (an
  explicit whitelist, same rule as registries), plus the purchases via
  `buildPlannedListPurchases` in a separate write (for BrickBudget to book as
  expenses; what was paid is deliberately public to the link holder), and the
  server reads it
  unauthenticated over the Firestore REST API. Sync is driven only by local
  payload changes, never by the list doc's own snapshot, or two devices with
  different price sources would rewrite each other in a loop. Keep the hook's
  `ready` gate: syncing before sets load publishes an empty list.
- **Price sources live in `userSettings/{uid}`** (one doc, `priceSources`
  list), via `usePriceSources`. localStorage `legoPriceSources` is only a
  first-render cache and the one-time migration source. Rules validate the list
  as a container, so adding a source never needs a rules change; keep the
  15-entry cap in step with `MAX_SOURCES`.
- **A default added later reaches existing lists once.** `ADDED_DEFAULT_IDS`
  in `lib/priceSources.ts` (kocka.hu, kockaaruhaz.hu and Tesco so far) are appended by
  `ensureBrickLinkSources`, which records them in `offeredDefaults` on the
  BrickLink entry (the doc allows no other key), so a removed one stays
  removed and Reset Defaults brings it back. `toStoredSource` must keep that
  field.
- **kocka.hu is a built-in lookup, not a URL template.** Its search is a
  Laravel POST form with a CSRF token, so `lib/kocka.ts` reads it with plain
  HTTP (token from the home page, cookies kept, one 419 retry, exact LEGO set
  match, 1.5 s between requests, a 30-minute session), on the server for the
  web and the desktop alike; `BUILT_IN_LOOKUP_IDS` keeps it away from Gemini,
  the desktop browser and teaching. Never hard-code or store the token. On
  the web a batch stops starting kocka.hu lookups after 40 s
  (`KOCKA_WEB_BUDGET_MS`), within Vercel's 60 s.
- **Built-in shops are found by id or by address.** `builtInLookupOf`
  (`lib/priceSources.ts`) names a source's lookup from its id, else from its
  shop (`LOOKUP_BY_SHOP`, `shopOf` = the last two host labels), so a user's
  own template or taught source for the same shop is read the built-in way
  too. `builtInQuotes` (`lib/server-api.ts`) reads each shop once per batch
  and gives the quote to every source naming it; only `isRecipeSource`
  sources go to Gemini or the browser recipes. A default is not added to a
  list that already has its own source for that shop (it is still marked
  offered).
- **kockaaruhaz.hu is a different shop from kocka.hu** (`lib/kockaaruhaz.ts`).
  Its search is a plain GET (the source's URL template), but a discounted
  card shows the old price inside the price element, so the server reads the
  cards' schema.org microdata (exact `mpn`, LEGO, HUF, in stock) with plain
  HTTP, no cookies sent back, 1.5 s apart, under the same web budget.
- **Tesco is desktop-only** (`lib/tesco.ts`, `DESKTOP_ONLY_LOOKUPS`). Its
  shop is behind Akamai, which refuses plain HTTP and headless browsers with
  a 403, so the desktop reads it with `fetchFreshPageHtml`
  (`desktop/src/scraper/engine.ts`): the installed Edge, headed off-screen,
  `hu-HU`, a temporary profile whose cookies and storage are cleared after
  each read and which is deleted on close, on the scraper's one queue. The
  data is the page's Apollo cache (`ProductType`: LEGO plus the exact set
  number, `isForSale`); a page without one is a refusal, never worked
  around. The web has no Tesco reader: `keepDesktopOnlyQuotes`
  (`src/lib/prices.ts`) keeps the quote the desktop last found, and only
  fresh quotes go into history rows. The shops a host can read come from
  `createBuiltInShops(scraper)` (`lib/server-api.ts`): any host of the price
  code besides `registerApiRoutes` (the Chrome app's local service, from
  CHROME.LT.LOOKUP) must build its shops with it and pass them to
  `builtInQuotes`; Tesco appears only when its scraper has
  `fetchFreshPageHtml`, so the service's scraper needs that method too.
- **alza.hu is a local-browser source read from a category listing, not a
  search** (`lib/alza.ts`, `DESKTOP_ONLY_LOOKUPS`, so the website keeps its last
  quote like Tesco's). A plain HTTP read gets Cloudflare's challenge, and
  robots.txt forbids `/search.htm*` and `/api/` but allows category and product
  pages, so the reader never searches: it walks the LEGO category
  (`ALZA_LISTING_URL`, about 930 cards, 24 a page) through the scraper's
  `fetchPageHtml`, following the pager's own `a.next` link one page at a time,
  1.5 s apart, and finds a set by the card's `data-code` `LO<set number>`
  (exact; for a card without such a code, the number standing alone in a LEGO
  name). The index is kept 30 minutes (`INDEX_TTL_MS`), one per scraper
  (`alzaFor` in `lib/server-api.ts`), so a batch and a card refresh share one
  read; a page that is not a listing (`AlzaRefused`) fails the whole read, and
  that failure is kept 15 minutes. **The product page found for a set is
  remembered** (`AlzaMemory`, `createAlzaMemory` in `lib/alza.ts`; the services
  keep it in a file, `createFileAlzaMemory` in `lib/alzaFileMemory.ts`, as
  `alza-products.json` in the data folder of `lt-lookup` and of `lt-prices`:
  set number to product URL, newest 1000, written atomically, a corrupt file
  read as empty): once the index has lapsed, a remembered set is read from its
  own page alone (`parseProductPage`, `priceFromProductPage`, through the same
  serialized, 1.5 s paced fetch as the listing walk, so the 15 minute refusal
  backoff covers both) instead of the 39-page walk. The page is accepted only
  when its Product sku is exactly `LO<set>` (else a LEGO name with the number
  standing alone), the offer is `NewCondition` and `InStock` or
  `LimitedAvailability` in HUF, the sticky stock line says "Raktáron", and the
  price box (the sale price when there is one) is within 1% of the JSON-LD
  price; an opened box (`LO<set>_openbox`), a sold-out or pre-order page, another
  product or a removed page drops that set's entry and the lookup falls back to
  the listing, which remembers the id again. A refused or unreadable page keeps
  the entry (nothing proved it wrong) and never gives a price. The memory is a
  convenience: a failing one never fails a lookup. Only a card whose stock line starts
  "Raktáron" counts: a sold-out, pre-order or "Felbontott" (opened box, same
  `LO` code, its own cheaper `-levne-` page) card gives no price, so an opened
  box never passes as the new set. The price is the card's primary price with
  VAT (the sale price when there is a strike-through one; `listPrice` is read
  but not shown). `createBuiltInShops` adds alza only for a scraper that has
  `fetchPageHtml`. Specs read the trimmed real listing cards and product pages
  in `lib/fixtures/alza/` (`refused.html` and any other synthetic page say so
  in their header), never the live shop. If
  the shop's markup changes, `parseListingPage` finds no listing and refuses
  rather than reading a wrong price.
- **A Clubcard price sits beside the regular one, never instead of it.**
  `PriceQuote.clubcardPrice` / `clubcardPriceHuf` / `clubcardUntil`, read
  only when the offer is running and below the regular price; `liveClubcard`
  (`lib/priceQuote.ts`) drops an expired one. It is the best price and the
  deal marks' price (`getLowestPrices`, `SetCard`), labelled Clubcard, with
  the regular price always shown under it (card tile, registry, planned
  list). History stores it as its own pair `<id>ClubcardPrice` /
  `<id>ClubcardPriceHuf` (`priceHistoryColumns`), and the chart's lowest line
  reads it (`lowestHistoryHuf`). The planned list stays ordered by the
  regular price, since BrickBudget reads `prices[0]`.
- **The desktop app is the website's scraper when it runs.** The desktop
  writes a heartbeat (`desktopStatus/{uid}`); the website hands "Update all"
  and card refreshes to it as `refreshRequests` docs, and the desktop claims
  and runs them with the normal refresh (`useDesktopWorker`,
  `src/lib/desktopWorker.ts`). **The website never watches the heartbeat**
  (LT.FIRESTORE-QUOTA.FIX-3): a live listener on `desktopStatus/{uid}` cost
  every open window one read per heartbeat (720 a day, of Firestore's free
  50,000). `watchDesktopSeen` (`useDesktopWorker.ts`, logic in
  `src/lib/desktopSeen.ts`) reads it with a plain `getDoc` when the page
  becomes visible (not again within 60 s of the last read, against tab
  flipping), then at most every 5 minutes while visible, never while hidden,
  and `readNow` reads once more right before a hand-off (`delegate`) and
  before `handleBatchRefresh`'s gate (`checkDesktop`, Firestore only), reusing
  a read under 10 s old, so a PC that came online since is not missed. The "a
  PC is online" state is the last value read, so it can lag up to 5 minutes
  on top of a 4-minute heartbeat (LT.FIRESTORE-QUOTA.KIT-HEARTBEAT: the
  desktop and the service beat every 4 minutes, 360 writes a day, and a
  desktop counts as online for 10 minutes; the window must stay above the
  heartbeat plus the 5-minute read, 4 + 5 < 10, which `desktopWorker.test.ts`
  checks);
  a missed "online" falls back to Gemini as before. Do not put an `onSnapshot`
  or the kit's `watchDesktop` on `desktopStatus` in page code
  (`useDesktopWorker.test.ts` reads the hook's source for it). Claim and cancel are transactions, so only one
  side acts on a request. The protocol is desktop-kit's `desktop-kit/sync/jobs`
  (vendored as `vendor/desktop-kit-0.2.1.tgz`): `desktopWorker.ts` keeps this
  app's names, collections and payload over it, and `refreshJobs` gives the
  website's hand-off and the daily request. The desktop's claim stays in
  `firestoreChannel`, at the head of the run queue it shares with the Drive
  mailbox (the kit's `serve` claims in a queue of its own). Change the protocol
  in the kit, except the claim timeout: this app waits 90 s for a claim, not
  the kit's 45 s (`TIMING` in `desktopWorker.ts`, given to every helper and to
  `createJobs`, because the service polls once a minute and a 45 s wait would
  cancel requests it had not yet seen). `TIMING` also sets the 4-minute
  heartbeat and the 10-minute window itself: they are the kit's defaults since
  desktop-kit 0f22529 (the vendored v0.2.1 holds them), repeated there so the
  numbers the page's reads depend on stay visible. The website falls back to Gemini when
  the desktop is offline, does not claim within 90 s, or fails. Through Drive the
  request is a `refresh` op (`DriveBackend.delegateRefresh`): replies polled
  every 5 s, the ops file removed if the desktop has not started in 60 s,
  and the Gemini run's writes held (`hold()`) and sent as one batch. `handleBatchRefresh`
  takes explicit `targets`, so keep it free of filter assumptions. The 4AM
  run is the same kind of request with a fixed per-day id
  (`scheduleDailyRun` / `dailyRunAction`), so several desktops signed in to
  one account run it once, not once each.
- **The local service is the website's scraper too** (CHROME.LT.WORKER,
  Firestore only, no Drive): `service/worker.ts` writes the same heartbeat
  every 4 minutes (`HEARTBEAT_MS`) and reads the account's pending `refreshRequests` every
  60 s (`POLL_MS`; REST has no listener; userId and status, equality only, so no
  composite index; 15 s was 5,760 reads a day, 11.5% of Firestore's free
  50,000, so the poll stays below the 90 s claim wait and no faster).
  `RefreshJob.runRequest` claims one only when its turn
  in the one-browser queue comes (a single write on the version it read,
  the REST form of the transaction), so a busy service lets the website
  fall back at 90 s like a busy desktop. Details go through
  `setDetailsViaBrowser` / `minifiguresViaBrowser` / `scrapeSetImages`
  (the routes' browser path) and `detailsRefreshWrites`
  (`src/lib/detailsRefresh.ts`, shared with App), and set writes keep to
  `SET_UPDATABLE_FIELDS` because the service account is not held to the
  rules. A desktop's fixed-id 04:00 request it claims is recorded as the
  day's run. The heartbeat cannot say which one is online, so the
  website's hand-off messages say "on your PC".
- **The website is an installable app (PWA), on pwa-kit** (`C:/git_personal/pwa-kit`,
  linked as `file:../pwa-kit`): `pwa.config.ts` states the manifest and the
  three quick actions the user picked (Track a set, Log a purchase, Refresh
  planned prices; `src/lib/quickAction.ts` reads the query each opens, once,
  in `App.tsx`); the Vite plugin writes `manifest.webmanifest`, adds the head
  tags and bundles `src/sw.ts` into `sw.js` with the build's file list for
  the precache (no hand-written manifest or worker in `public/`: the plugin
  stops the build if one returns). Icons are in `public/icons/` (Glim the Ghost on an
  app tile, baked with `docs/design/logo-minifigs/make_icons.py`, which also
  writes the desktop app's `desktop/icons/<size>.png`, so both apps show the
  same image; the desktop build wraps those into `dist/icon.ico` with
  `desktop/icon.mjs`). Navigations are
  network-first with the cached `index.html` offline; `/api/` and other
  origins are never touched; updates take over at once (`update: 'auto'`). The
  worker is registered on the production website only (`src/lib/pwa.ts`), not
  in dev or the desktop build (`--mode desktop` has no PWA).
- **The installed Chrome app has a tray icon from desktop-kit's local service**
  (`src/lib/trayService.ts`, `useTrayService`; off in the desktop app and Demo
  Mode). Its menu is the desktop tray's: Open, Refresh prices now and
  Settings... (quick actions: `/?filter=planned&refresh=prices` and
  `/?open=storage`, which opens `WebStorageDialog`), Start with Windows (the
  service's own start at sign-in, not the app's) and Quit (`window.close()`).
  The tooltip is `storageLine` (`src/lib/storageSummary.ts`). pwa-kit 0.6.0's
  `connectService` drops fields it does not know, so the page posts `status`
  and `menu` to `/tray/bricktracker` itself; keep both in step with
  desktop-kit's `MENU_TOKEN`.
- **Automatic refresh is desktop-only**, daily at 04:00 local. The scheduler
  in `App.tsx` is gated on `isDesktopApp` (`src/lib/platform.ts`, set by the
  Electron preload). The web app refreshes only when asked, so it does not
  spend Gemini quota per open tab.
- **A purchased set (`status: 'ordered'`) is never priced.** One rule,
  `needsPriceRefresh` (`src/lib/priceRefresh.ts`, with `setsToPrice`,
  `dailyTargets` and `requestTargets`), behind every price read: the service's
  daily, Refresh now and request runs (`service/refresh.ts`, whose counts and
  `lastRun.sets` cover only the sets it priced), `handleBatchRefresh` /
  `runDesktopRequest` in `App.tsx`, and the card (`SetCard` shows what was
  paid, no price-refresh control). Only a `prices` request drops purchased
  ids; `details` and `all` keep them for the details phase (LEGO info, image,
  figures), and their price phase filters again. The page's 04:00 run covers
  the account's planned sets whatever tab is open, not the view. The
  price-drop alerts ignore purchased sets too (`priceDrops.ts`). Stored price
  history of a purchased set is kept. A new price path must go through the rule.
- **A price run writes a set document only when what it shows changed**
  (LT.FIRESTORE-QUOTA.FIX-6). `priceRefreshWrites` (`src/lib/priceRefresh.ts`)
  returns `setUpdate: null` when the prices to store equal the set's own
  `marketPrices` (`marketPricesDiffer`) and no name or image is to be filled in
  from a listing, so an unchanged set costs one write (its history row, which is
  always written: it is the chart's reading for the day) and wakes no client;
  a changed set gets both writes as before. Not a change: the top-level
  `exchangeRate`, every quote's `priceEur`, and the *derived* amount of a quote
  moving within `DERIVED_DRIFT` (1%): Gemini keeps `price` and moves `priceHuf`,
  BrickLink keeps `priceHuf` and moves `price`, both moving is a changed price.
  A stored amount can lag the real one by under 1% and never more, since every
  run compares with the stored quote, not the day before. **The stamp:** a run
  uses one run time for all its sets and passes `{ stamp: true }` for its first
  priced set, which then gets `{ lastPricesRefreshTime }` alone when unchanged
  (`service/refresh.ts` `priceSets`, `handleBatchRefresh`), so the readers of
  the newest `lastPricesRefreshTime` over all sets (`newestPriceRefresh`, the
  refresh button's "last updated") stay current; a deleted first set hands the
  stamp to the next. Nothing reads a set's own `updatedAt`. **Price-drop marks**
  (`priceDrops.ts`) used to clear when the next run rewrote the set; an
  unchanged set gets no new reading now, so `countPriceDrops` counts a drop
  only while its reading is within `DROP_WINDOW_MS` (18 h) of the newest run.
  The service's set rows carry `marketPrices` (read with the set, no extra
  read). A set deleted while the run is on is noticed only when its document is
  written, so an unchanged one leaves an orphan history row, which no rule or
  reader reaches. `SetCard`'s own card refresh still always writes (a click).
  A new price path asks `priceRefreshWrites` instead of writing the set itself.
- **The Chrome app's daily backup is a desktop-kit local service**, `lt-backup`
  (`service/backup.mjs`, logic in `service/backupService.ts`): the desktop's
  7 daily backups for an account in Firestore. desktop-kit/service's
  `startServiceBackup` (desktop-kit vendored as `vendor/desktop-kit-0.2.1.tgz`)
  reads the account over Firestore's REST API as a service account and keeps
  the desktop's format and layout (`state.json` and
  `backup/state-<day>.bak`, the newest 7) at 05:00 on each PC where it is on.
  The service account key comes from an environment variable the user sets on
  the PC: `BRICK_TRACKER_FIRESTORE_KEY_FILE`, the absolute path of the key's
  JSON file (a path, not the key: `setx` cuts a value at 1024 characters and a
  key is about 2.4 KB), kept outside every repository. `leaseFirestoreOf`
  (`keyFileVariable`) reads it only when a run signs in, with no key store
  (never DPAPI, safeStorage, Credential Manager or keytar); its project is
  the key's `project_id`. The shared lease's key file is the way only while the
  variable is not set, and with neither the service says Firestore is not set
  up and writes nothing. The app's data lives in a **named** database (the
  website's `VITE_FIREBASE_DATABASE_ID`), but `leaseFirestoreOf` answers
  `(default)` when the lease names none, so with the key file variable and no
  database in the lease (solo, none, or an entry without `databaseId`)
  `resolveFirestoreTarget` (`service/firestoreTarget.ts`, below) takes the id
  from the non-secret `BRICK_TRACKER_FIRESTORE_DATABASE`: an invalid id
  (`isDatabaseId`) is refused (nothing is backed up, a warning names the
  variable), unset keeps `(default)` with one warning naming it. A lease
  entry's `databaseId` always wins, and the variable is ignored when the lease's
  own key is used (key file variable unset). **`lt-prices` finds Firestore the
  same way, through the same resolver**
  (`resolveFirestoreTarget(ctx, messages, env, warn)`, with each service's own
  words in `TargetMessages`: `BACKUP_MESSAGES` say "nothing is backed up",
  `PRICES_MESSAGES` "no prices are refreshed"; `startPrices(ctx, env, fetchImpl)`
  takes the environment and a stub fetch for tests). So a PC on lease `solo`
  needs only the two variables for the price refresh, and `lease app add` (which
  turns the lease into the shared Firestore form and leaves the other apps'
  leased services unconfigured) is the other route, not a requirement. With
  neither route `NOT_SET_UP` names both. Nothing else in `lt-prices` needs the
  Firestore lease form: in solo the host's own run claim is desktop-kit's local
  `soloLease`, and the day's claim in `service/refresh.ts` is the account's
  Firestore `refreshRequests/daily-<uid>-<day>` document, written by the key's
  service account whatever the lease form; lease `none` runs no leased service
  at all, so no resolver can help there. With the key file variable set and a
  lease entry for the app, the entry's project and database win but the
  variable's key signs in (desktop-kit's `leaseFirestoreOf`). A body Firestore
  sends that cannot be read (a reset
  while streaming, a proxy's page, a 200 that is not a page) fails the whole
  run, so a copy is whole or not made and the earlier files stay.
  The service account is not held to the rules, so `backupSpec` names exactly
  the account's documents (its sets with their price history, settings,
  planned list, registries with reservations). Price rows are create-only with
  the server's `createdAt`, so a set's history is read whole once and then only
  its new rows, within a 3,000-read budget a run (`BACKUP_READ_BUDGET`; a
  first or rebuilt copy takes a few days, the rest waits for the next run) and
  a failed run is tried again every 3 hours (`BACKUP_RETRY_MS`), both given to
  the kit's `startServiceBackup` in `startBackup` and tighter than its
  defaults (10,000 reads, 30 minutes), so a failing day costs a bounded part
  of Firestore's free 50,000 reads. The account is
  `BRICK_TRACKER_UID`, else `localService/lego-tracker`'s uid (what the
  Chrome app named to `lt-prices`); the folder is `BRICK_TRACKER_BACKUP_DIR`,
  else the service's own. A mass drop keeps the copy before it for good.
- **Firestore's free quota running out is remembered and said plainly**
  (LT.FIRESTORE-QUOTA.FIX-8; 50,000 reads a day, reset at midnight in
  `America/Los_Angeles`, about 09:00 in central Europe). The maths is one pure
  module, `src/lib/quotaReset.ts` (`nextQuotaReset` with `Intl`, never a fixed
  offset, so summer and winter both hold; `quotaResumeAt` adds a 2 minute slack;
  `createQuotaMemory`, `isQuotaAnswer` for a 429 / RESOURCE_EXHAUSTED about the
  quota and not another 429; the words). **Services:** one `QuotaMemory` per
  service. `service/firestoreRest.ts` (given `quota`) sends nothing while it is
  out and throws `FirestoreQuotaError` (whose message says when it is back), so
  a refused call is not repeated into the quota's own limits. `lt-prices` shares
  the memory with the store, the worker (`worker.ts` skips its heartbeat and its 60 s poll
  while out) and the job; its status carries `quota` and
  `missedDaily`, and the page shows them (`quotaLine`, `ServiceRefreshPanel`,
  which also disables Refresh now). `lt-backup` puts `quotaAwareFetch` under the
  kit's reader and keeps the kit's own 3 hour retry. **The missed 04:00 run:**
  the host's `ctx.daily` writes "done today" before it runs and never retries, so
  a daily run the quota stops saves `missedDaily` beside `lastRun` in the status
  file, and `lt-prices` has its own 60 s timer (not `ctx.every`, which claims
  through the lease and would fail just then) that asks `job.catchUpDaily` to
  run it once after the reset, while the refresh day is still today. It still
  claims `refreshRequests/daily-<uid>-<day>`, taking over only a leftover claim
  made inside the stopped run's own window, so a desktop app or another PC that
  ran the day meanwhile is not run twice. **The page:** the SDK never fails a
  listener or a write for the quota (RESOURCE_EXHAUSTED is transient to it); it
  logs "Using maximum backoff delay" on each retry, which `onQuotaExhausted`
  (`src/lib/firestoreLog.ts`, the one shared `onLog` handler) hands to
  `createQuotaWatch` (`src/lib/quotaWatch.ts`): the `quota-exceeded` health
  notice is held while reports keep coming and goes after 5 quiet minutes, so
  there is no timer to the reset to get wrong, and the SDK itself recovers after
  it (nothing to reload). `handleFirestoreError` maps `resource-exhausted`, and
  `stepsFor('quota-exceeded')` is worded for the browser. A batch refresh's writes
  wait for the server at most 20 s (`settleOrPending`, `pendingWritesMessage`
  in `src/lib/pendingWrites.ts`), then say the prices are saved on this device
  and sent later. Do not add a fixed-offset reset time, or a page timer to the
  reset, anywhere.
- **The header set search** (`SetSearch.tsx`, the user's pick A from
  `docs/proposals/lt-set-search/`) is plain web UI, so the website, the Chrome
  app and the desktop app share it with no platform branch. The matching is
  pure and works on the loaded data, never a server call per keystroke
  (`lib/setSearch.ts`: a number matches the bare stored number by prefix, with
  or without `-1`; a name needs every term to start a word; accents and case
  folded). It covers planned and purchased sets, gift registries with who
  reserved (`useSearchRegistries`, read lazily on first focus, skipped when
  the backend has no registries, demo registry in Demo Mode) and figures in a
  series checklist. A name cannot prefill the add form (it takes a number), so
  the miss row shows "You searched for ..." instead. `SetCard` takes an
  optional `focus` prop (`SetCardFocus`) to scroll to and flash a hit; keep
  that prop's callbacks stable for the memo. The field is capped at 420px
  (`lg:max-w-[420px]`) with real margins, and the header's button groups are
  `flex-none` so they never shrink into it. The title (`h1`) is hidden below
  `md` and from `lg` to `xl`, so the field fits at 640-767px and at 1024px.
  The header logo is Glim the Ghost (`AppLogo`, the app icon's artwork from
  `public/icons/`, 40px in the header, 80px on the sign-in card), not the old
  astronaut.
- **The All / Planned / Purchased filter has two shapes on one state**
  (LT.PHONE.BOTTOM-MENU, `src/components/StatusFilterBar.tsx`, words and
  `filterSetsByStatus` in `src/lib/statusFilter.ts`). Below 768 px (Tailwind
  `md`, SmakMal's line too) it is `StatusFilterBottomBar`, a `nav` fixed to the
  foot of the window (icon over the word, `max(0.875rem, safe-area-inset-bottom)`
  padding, z-40 under the modals); from 768 px up it is the toolbar's
  `StatusFilterSwitch`, so the desktop layout and the Chrome app in a PC-sized
  window are unchanged. `App` reserves 5.5 rem plus the inset at the foot of
  the page and lifts every bottom-fixed button and toast (`max-md:bottom-[calc(...)]`)
  above the bar; the Magazines view has no filter and no bar. A new bottom-fixed
  element needs the same lift. `scripts/phone-bottom-menu-check.cjs` checks both
  widths in Edge (Demo Mode, not in CI).
- **Retiring sets come from LEGO.com's last-chance page.** `GET /api/last-chance`
  (`lib/server-api.ts`, logic in `lib/lastChance.ts`) reads robots.txt, then
  every page of `/hu-hu/categories/last-chance-to-buy` one at a time (1.5 s
  apart, honest user agent), from the page's embedded `__NEXT_DATA__` (the
  Apollo cache: `ProductListingPage.tiles` and `.pagination`, a tile's product
  `productCode`). One read per 6 h at most (cache, plus `s-maxage`); a refusal
  or bot wall is a 502 that is not retried for an hour and never worked around;
  a failed page fails the whole read so a partial list never un-marks sets.
  Specs read the stored copies in `lib/__fixtures__/`, never the live site.
  The client (`useRetiringWatch`, `src/lib/retiring.ts`) checks on start and
  every 3 h, keeps the mark per device in localStorage `bt.retiring.v1` (not on
  the set: the sets update rule is in the Firebase store), derives
  `LegoSet.retiringSince` for planned sets on the page (never written to a
  backend), and `compareSets` puts retiring planned sets first. A set that
  leaves the page loses the mark but keeps its record, so it is not announced
  again. The look is the user's pick from `docs/proposals/retiring/` (C plus
  D's toast): `.retiring-set` / `.retiring-flag` / `.retiring-chip` in
  `src/index.css`, the header bell and the bottom-right toast in
  `RetiringNotices.tsx`. Each set is announced once: `src/lib/retiringInbox.ts`
  keeps one entry per set in localStorage `bt.retiring.inbox.v1` (the bell
  holds it until read) and the toast shows once; a system notification joins
  only while the page is hidden and the user already allowed them (the app
  never asks for the permission).
- **The LEGO magazines are BrickBudget's, shown read-only** (LT.MAGAZINES.MAKE,
  design D, the user's pick from 17 Dec): a view of its own (`MagazinesView`,
  `view` state in `App.tsx`) from the header's Magazines button, a shelf per
  series, a spine per issue, the issue panel under its shelf. Never add a fourth
  segment to the All / Planned / Purchased filter. LEGO Tracker never reads the
  magazine shop: on a PC the list comes from BrickBudget's `bt-magazines`
  local service (`GET /catalog`, covers from `GET /image/<id>/0` as blobs,
  `POST /seen` and `POST /notified`; `src/lib/magazines.ts`), else, after a
  "Connect BrickBudget" click, from BrickBudget's synced Firestore copy
  (`users/{uid}/magazines` and `meta/magazines`) through a second, named,
  read-only Firebase app (`src/lib/brickBudgetCloud.ts`, configured by the
  non-secret `VITE_BRICKBUDGET_FIREBASE_CONFIG`). Bought, wanted and copies
  belong to BrickBudget: nothing here writes them, and the panel links
  `VITE_BRICKBUDGET_URL/?magazine=<id>`. New issues join the bell
  (`RetiringBell`'s `magazines`) and a system notification while the page is
  hidden (`src/lib/systemNotice.ts`; the permission only from the view's
  "Tell me about new issues" click), whose click opens `?open=magazines`.
  Seen and notified marks for the synced copy stay on the device
  (`bt.magazines.seen.v1`, `bt.magazines.notified.v1`). Demo Mode shows
  `DEMO_MAGAZINES` and never asks the service. `scripts/magazines-check.cjs`
  checks the view in Edge (Demo Mode, not in CI).
- **The Electron desktop app is retired** (CHROME.RETIRE): `desktop/`, its
  installer, updater, packaging and desktop-only sign-in are gone, and so is
  `--mode desktop`. The local service (`service/`, on desktop-kit's host) is
  the local browser. It reuses `registerApiRoutes`, passing `{ scraper }` to
  swap Gemini for Playwright in the price routes; do not fork the routes.
  Scraper launch settings (staged Chromium, headed off-screen,
  `locale: 'en-US'`) each fix a real block; see `service/kitScraper.ts`
  before changing them. The page code that still reads the old Electron
  bridge (`window.legoTrackerDesktop`, `isDesktopApp` in
  `src/lib/platform.ts`) is dead: always false, left for a later removal.
  Recipes are declarative data
  (`lib/scrapeRecipe.ts`), never code; `/api/teach-source` has Gemini write
  one and test-runs it, and it 404s on the web (no browser there; the
  website teaches through the local service's lt-lookup).
- **Recipes, teaching and the Gemini key are shared code.** The recipe
  format, matching rules, teaching loop and in-page helpers live in the
  `shop-teacher` package (github.com/zgyorkei/shop-teacher), also used by
  BrickBudget; `lib/scrapeRecipe.ts` and `lib/teachSource.ts` only re-export
  them under this app's names. Change them there, tag a release and bump the
  dependency in the root `package.json`.
- **The Gemini key** is the one shared with the user's other apps. The web
  deployment reads `GEMINI_API_KEY` from the environment. No secret goes in
  the repository.
- **No packaging in this repository.** There is no installer, updater or
  signing step, so the 7-Zip rule has nothing to apply to here; the Chrome
  app is the website installed from Chrome.
- With a local browser (the local service) the set-details route reads LEGO.com first in the browser
  (`scrapeLegoInfoViaBrowser`: official HUF price, image, en-us name), with
  Brickset for gaps; image and minifigure routes retry failed requests through
  the browser (`fetchPageHtml`). None of them call Gemini. Keep the parsers
  HTML-in (`parseBricksetSetPage`, `parseLegoProductPage`, ...) so both fetch
  paths share them. `parseLegoProductPage().isProduct` guards against LEGO's
  not-found page, and Brickset's "{?}" title (or a bare "633412-1") means
  "no name yet".
- **The figure checklist is for collectible series**, told by number first
  (`isMinifigureSeries`, `src/lib/minifigureSeries.ts`): LEGO names them
  only "Series 30" or "F1 Collectible Race Cars Series 2", so a name check
  misses them. `/api/minifigures` reads Brickset's set search first: a
  series shows its random pack (sub-set 0) and one sub-set per figure, while
  its "minifigs in" page for sub-set 1 names only the first figure. A series
  card without figures asks again when it shows (`checkSeriesFigures`: once
  a day per device in localStorage `bt.minifigs.checked.v1`, one at a time,
  `?auto=1` so the web never spends Gemini on it).
- **Shop listings can name and picture a set** that LEGO.com and Brickset
  do not know (promotional items such as 633412). Desktop price quotes carry
  the listing's `title` and `image`; `identityFromQuotes`
  (`src/lib/setIdentity.ts`) fills only a placeholder name
  (`isPlaceholderName`) or a missing image, and `mergeLookupName` stops a
  details lookup from replacing a real name with a placeholder. Never let
  either overwrite a real name or image.
- **BrickLink price = cheapest New lot that is sealed or complete.** It reads
  per-lot listings (`catalogifs.ajax`), not the price guide's aggregate Min,
  and also drops lots whose description admits missing parts or minifigures
  (`isIncompleteLotDescription`), because sellers mislabel partial sets as
  Complete.
- **Links handed to other people go through `publicAppUrl`**
  (`src/lib/appUrl.ts`): registry links and the Planned Sets API URL. The
  desktop app (localhost) uses the website address from its setup; the
  website uses `VITE_PUBLIC_APP_URL`, else its own origin, so self-hosted
  copies link to themselves. Never hard-code a domain again. "On this PC
  only" has no public links: the planned list uses
  `localPlannedListApiUrl` (this PC's own address, said as such).
- **Demo Mode is curated data** (`src/demoData.ts`): Brickset image URLs
  (LEGO's old image CDN is gone), dates relative to today, generated price
  history (`demoPriceHistory`), and the built-in `/registry/demo`
  (`RegistryView` never touches Firestore for it). It must never show anybody's
  real data.
- **The intro and setup guide is GitHub Pages from `docs/`** (`index.html`,
  `shots/`, `.nojekyll`). Screenshots come from Demo Mode via
  `node scripts/capture-docs-shots.cjs` against `npm run dev`; re-run it after
  visible UI changes, and keep the setup guide in step with `.env.example`,
  `firestore.rules` and the desktop build.
- **Firebase config and rules deployment live in their own Firebase store**,
  not in this repo. The absence of `firebase.json` / `.firebaserc` here is
  deliberate, so do not add one or try to wire up `firebase deploy`. The
  in-repo `firestore.rules` is the readable source of record; edits to it have
  to be synced to the Firebase store to take effect. There are no rules tests
  yet; `security_spec.md` documents the intended invariants.
- **Client Firebase config** resolves in `src/lib/firebaseConfig.ts`: the
  desktop setup on desktop, else `VITE_FIREBASE_*` env vars, else a gitignored
  `firebase-applet-config.json` (see `firebase-applet-config.example.json`
  for the shape). A website without Firebase is valid when it has
  `VITE_GOOGLE_CLIENT_ID` (it then reads the desktop's copy through Drive);
  with neither, `main.tsx` shows a "not set up" screen, and a website build
  stops (`checkFirebaseConfig` in `vite.config.ts`); CI opts out with
  `ALLOW_MISSING_FIREBASE_CONFIG=1`, real deployments must not. Registries
  need Firebase: without it `/registry/:id` says why (`/registry/demo`
  still works).

## Conventions

- `tsconfig.json` runs `strict` plus `noUnusedLocals` / `noUnusedParameters`.
  Unused imports are build errors, not warnings.
- Route all price formatting through `src/lib/currency.ts` and all
  "cheapest prices" logic through `src/lib/prices.ts`. Both exist because the
  logic was previously duplicated across components and had already drifted
  (two different locales for the same amount).
- `SetCard` is wrapped in `React.memo`. Callbacks passed to it must be stable:
  the `useSets` CRUD functions are `useCallback`'d and `onDelete` is hoisted.
  An inline arrow prop silently defeats the memo.
- Use the `Modal` component (`src/components/Modal.tsx`) for dialogs. It
  supplies `role="dialog"`, focus trap, focus restore, and Escape handling,
  and portals to `<body>`: rendered inside a transformed ancestor (SetCard is
  a motion `layout` element) a fixed overlay is positioned relative to that
  ancestor instead of the screen.
- Surface errors in the UI rather than `alert()`. `useSets` exposes an `error`
  field; component-level failures set local error state.
