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
to a `DataBackend` (`createFirestoreBackend(uid)` or `DriveBackend`, memoised
in `App`), and the signed-in user comes from a `SessionProvider`
(`firebaseSession`, `googleWebSession`) through `useSession` as an `AuthUser`,
never Firebase's `User`. `useSession`'s user is `undefined` until the session
is restored, then the user or `null`; `useSets` stays `loading` until then,
which `usePlannedList`'s ready gate depends on. Registries, the planned list
and the desktop hand-off still use Firestore directly through `getDb()`.
Firebase starts lazily (`getDb()` / `getFirebaseAuth()` in
`src/lib/firebase.ts`), so importing a module never throws when no project is
configured. `getDb()` opens Firestore through desktop-kit's `openFirestore`
(`desktop-kit/sync`) with its offline copy on disk (IndexedDB, all tabs).
Firebase problems are classified in `src/lib/dataHealth.ts` (offline is a
pill, the rest `DataSourceBanner`). Firestore 12 reports a missing database
only as a logged warning and then looks offline, so `src/lib/firestoreLog.ts`
(`onLog`) turns it into that health state, and into a `useSets` error.
`SET_UPDATABLE_FIELDS` (`lib/data/setFields.ts`) must match the sets update
rule; its test reads `firestore.rules`.

**Retired (CHROME.RETIRE): the Electron desktop app, and its page code
removed (LT.FIRESTORE-QUOTA.FIX-9).** `desktop/` is gone (its main process:
the local-first copy in `<userData>/data/<googleSub>/` with its `store` IPC
bridge, the Drive publisher and inbox in `desktop/src/drive/`, the Google
session, the setup window, the packaging, the two storage modes), and so is
the page code that read its bridge (always false since then): the local-first
backend (`LocalBackend`, `lib/data/storeBridge.ts`, the sync to Firestore in
`src/data/firestoreSync.ts` and `useDesktopSync`, `lib/appConfig.ts`,
`desktopSession`), its reducer (`lib/data/store.ts` keeps only `SetRecord`,
`HistoryRow` and `mergeHistory`), `applyOps` (`lib/data/ops.ts` keeps
`checkOp` / `validateOpBatch`, which the Drive backend's batches use),
`StorageStatus`, `DataStatusBanner`, `isDesktopApp`, `ApiOptions.localPlannedList`
(`GET /api/planned-sets/:token` reads Firestore only) and the page's own 04:00
scheduler in `App.tsx` with its `runDesktopRequest` (the local service runs the
daily refresh, see below). Read them in git history before the commit that
carries LT.FIRESTORE-QUOTA.FIX-9. The Google session's refresh token, kept
with `safeStorage`, went with the app: no file or key store on the PC holds a
Google token now (the website's session keeps its own only sealed in the
browser's cookie, see "The website reads the desktop's copy" below).

**The Google Drive mailbox** (Phase 5): the phone and website reach a desktop
copy through the account's Drive app-data folder (`drive.appdata`, one Cloud
project holds the Desktop and Web clients and they share the folder). Layout
and single-writer rule in `lib/drive/layout.ts`: only the desktop wrote
`snapshot.json.gz`, `status.json`, `history-*.json.gz` and `reply-*.json`;
websites only create `ops-<ts>-<batchId>.json`. **Its writer, the desktop's
publisher and inbox, went with the Electron app**, so nothing in this
repository publishes a snapshot now; the website's side (`DriveBackend`,
`lib/drive/`, `validateOpBatch`) is kept because a Drive folder written
earlier, or by a future writer, is still read through it. It is a candidate
for its own retirement. The desktop's Google session (`googleSession.ts`,
refresh token in `google-session.bin`) is gone with the app; signing out there
forgot the token and **never revoked it**: Google ties consent to the project,
so a revoke would cut every client's access (the website's, other PCs'). The
website's sign-out does the same.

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
12 of 64") or the last run and how it went, with Refresh now. **Refresh now
runs Update All's own path in the page, not the service**
(LT.REFRESH-STRIP.429): `handleBatchRefresh({ targets, pricesOnly: true })` in
`App.tsx` over `setsToPrice(activeSets)`, handed to the panel as `pageRefresh`
(`StripPageRefresh`, `src/lib/localService.ts`). The service's run reads the whole
account (`where sets userId`: N reads, plus the account and `userSettings`) over REST
and is refused with 429 when Firestore's free reads are out; Update All reads
nothing new (the sets are loaded) and writes through the SDK, which keeps the
writes and sends them later, so the strip costs no read of its own and works
where Update All does. `batchRefreshPlan` (`src/lib/priceRefresh.ts`) is the one
rule for what each path covers (prices only skips the details, figure and image
steps); `src/stripWiring.test.ts` reads `App.tsx` for the wiring. The service's
POST `/refresh` is the strip's way only when the page has no planned sets (and
Demo Mode has no strip). The strip's line is the newer of the page's run and the
service's last run (`stripRunLine`), so an old service failure does not stay
on it. The panel never names the PC that ran or runs the refresh (the user:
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
`src/lib/platform.ts` keeps `localBrowser()` ('service' or null;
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
exclusive. **Inside `App` every view has an address too** (LT.PHONE.SETTINGS.MAKE):
`/` (the sets), `/magazines`, `/deals` and `/settings`, kept by `useViewRoute`
(`src/hooks/useViewRoute.ts`, the pure rules in `src/lib/viewRoute.ts`) over the
History API: `pushState` on a change, a `popstate` listener, so the browser's and the
phone's Back return to the sets; the query and hash stay (a quick action's
`?open=...` is read once and the view it names takes over), and any other path is
the sets. `server.ts` and `vercel.json` already send every path to `index.html`.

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
  headers and `no-store`; do not loosen them. The local services' host
  (`lt-lookup`) passes `webSession: false`, so the session routes exist only on
  the website.
- **A set's priority is editable after it is added** (LT.PRIORITY-EDIT). The
  card's priority badge is a button (a plain label in Demo Mode, `readOnly`)
  that opens a small `Modal` with `PriorityPicker`
  (`src/components/PriorityPicker.tsx`), the same low / medium / high control
  as the add form in `App.tsx`; one tap saves `{ priority }` through the card's
  `onUpdate` (`updateSet`, `priorityUpdate` in `src/lib/priority.ts`) and closes
  it. `priority` was already in `SET_UPDATABLE_FIELDS` and the sets update rule,
  so no rules change; the card and `compareSets`' priority orders read the set,
  so both follow at once. The picker works the same on the phone layout (a
  portalled dialog, no layout of its own).
- **A set can be edited after it is added** (LT.SET-EDIT: the user could not reach a set's own
  deal percentage once it was added; the chip that opens its dialog shows only on a planned set in
  the Deals view or one that already has its own percentage). **One Edit entry on every card:** the
  pencil ("Edit set") first in the card's header button row, the same DOM on the phone and the PC
  layout, shown in Demo Mode too (no `readOnly` gate). It opens `SetEditDialog`
  (`src/components/SetEditDialog.tsx`; the hook-free `SetEditFormView` is the markup, tested by
  calling it) with the set's current values: number, name, theme, priority (`PriorityPicker`), the
  deal percentage of a planned set (the global one, or "This set only" with `DealStepper`, plus the
  `dealHint` preview) and the quantity of a purchased set (1 to 99). **The rules of the save are one
  pure module, `src/lib/setEdit.ts`:** `setEditErrors` (what is wrong, field by field) and
  `planSetEdit(set, draft, knownThemes)` build **one** update of only the changed fields, through the
  helpers the card's own pickers use (`priorityUpdate`, `themeUpdate`, `dealThresholdUpdate`), so
  "changed" means the same on every path; nothing changed means no write at all, and Cancel,
  Escape and the backdrop never write. No extra reads, no polling. **A changed number** writes
  `setNumber` and `hasFetchedLegoInfo: false`; the card's existing effect (on `set.setNumber`,
  `set.status`) then reads the details again by itself, `delegateRefresh` path included. A
  *different* base number (`baseSetNumber`, so "75192" to "75192-2" is the same set) also starts the
  set's own details over (`startedOver`: name `Lego Set <n>`, no picture or lego.com link or price,
  `marketPrices {}`, no figures, theme `''`), because a details lookup keeps the old value when it
  finds nothing; a name or theme typed in the same save wins. The price history of the old number
  stays under the set's document (rows are keyed by the set, not the number). **`setNumber` is now
  updatable:** `firestore.rules` (update `hasOnly` list), `SET_UPDATABLE_FIELDS`
  (`lib/data/setFields.ts`, no longer in `SET_CREATE_ONLY_FIELDS`) and `checkSetFields`
  (`lib/data/ops.ts`, `SET_NUMBER_RE`); **the rules must be synced to the Firebase store by hand**,
  and until they are a save that changes the number is refused. `dealSaveError`'s fourth parameter
  names the fields the rules must allow (`'setNumber and dealThreshold'` for this dialog), so the
  card says why. A refused save is said on the card (`onError={setDealSaveMessage}`, the red line
  under the theme chip) because the dialog has closed by then. **App** gives every card
  `updateCardSet` (a `useCallback` around `updateSet`; in Demo Mode it edits `mockSets` in memory
  and never reaches the backend), in the list and in the Deals view's `renderDealSet`. Specs:
  `setEdit.test.ts`, `SetEditDialog.test.ts`, `setEditWiring.test.ts`, `dealSaveError.test.ts`;
  `PORT=3144 VITE_GOOGLE_CLIENT_ID=<dummy> npx tsx server.ts` plus `node scripts/set-edit-check.cjs`
  mounts the real `SetCard` over a fake account kept in localStorage
  (`scripts/set-edit-harness.tsx`) in Edge at phone and PC sizes and checks the edit, the reload,
  Cancel, the number's re-read and a refused save (not in CI; the page under `scripts/` is outside
  tsconfig).
- **A set card lists the sources with a price first** (LT.PRICE-ORDER: the user, "a source that
  does have a price should be shown first, with the ones without sliding back"). One pure rule,
  `splitSourcesByPrice` (`src/lib/sourceOrder.ts`, "has a price" is `isPriceQuote`, as the N/A
  tile used to test): `priced` and `unpriced`, **each in the source list's order, never sorted by
  price** (the tiles show every source's own figure and the deal colouring marks the cheapest).
  `SetCard` draws one tile per priced source (`data-priced-source=<id>`, the deal colouring,
  Clubcard and "Mark as purchased" unchanged) and puts every source without a price into ONE small
  "No price" tile at the end (`data-no-price-group`, `role="group"`, `aria-label` "No price: A, B",
  the names as chips with the full name as `title`, `NO_PRICE_TILE_SIZE` 96 to 240 px); the full N/A
  tile is gone, so the visible width is the priced tiles. Only `SetCard` lists a set's sources as
  tiles (the Deals view gets it through App's `renderDealSet`; registries, the planned list and the
  gift registry use `getLowestPrices`, priced only, and are unchanged); TeachSourcePanel and
  SourceIdInput live in the Sources settings, not on the card. **The order does not move under the
  user:** while the tiles are scrolled (`onTilesScroll`, still for `SCROLL_IDLE_MS` 350) the priced
  tiles keep the order they had (`heldPricedIds`, `orderLike`), a price arriving meanwhile waits at
  the end of them, and the new order shows when the scroller has been still. **A tile put in front
  needs the scroller sent back to its start:** the browser re-snaps to the tile it was on and scrolls
  a new first tile out of sight to the left, so a `useLayoutEffect` sets `scrollLeft = 0` when the
  order of the tiles changed and the scroller was at its start (`tilesAtStart`); one the user had
  scrolled away is left to the browser's scroll anchoring (Chrome; Safari has none, not tested).
  `src/lib/sourceOrder.test.ts` (ordering plus a read of `SetCard.tsx` for the wiring);
  `PORT=3147 VITE_GOOGLE_CLIENT_ID=<dummy> npm run dev` plus `node scripts/price-order-check.cjs`
  mounts the real card over ten sources (`scripts/price-order-harness.tsx`) and Demo Mode in Edge at
  phone and PC sizes (prices arriving and going, the held order with the real Scroll right button, the
  Deals view; screenshots in `docs/screens/LT.PRICE-ORDER/`; not in CI, the page under `scripts/` is
  outside tsconfig).
- **A set's LEGO theme is one field, filled by the details lookup and the user's
  own choice wins** (LT.THEME-FILTER; the user's pick A from
  `docs/proposals/themes-deals/`, with "Theme" as the word, never "Line"). The app's
  colour switcher is **Looks** (a card in Settings), not "Themes": keep the two
  words apart. `LegoSet.theme` (a string, `''` or absent when none) is in
  `SET_UPDATABLE_FIELDS`, the sets update rule's `hasOnly` list and `isValidSet`
  (`theme is string, size <= 60`); **the rules must be synced to the Firebase store
  by hand**. The grouping is the user's small table, in one pure module
  (`lib/themes.ts`, no imports: server, page and service share it):
  `canonicalTheme` merges DC Comics Super Heroes / DC Super Heroes / DC / Batman into
  "DC / Batman", files Creator with the subtheme "3 in 1" (or the theme "Creator
  3-in-1") under "Creator 3-in-1", drops the trademark marks LEGO.com adds ("Star Wars™"), puts the
  few names the two sources spell differently on one (`THEME_ALIASES`, a `Map` so a typed
  "constructor" is no alias: Marvel Super Heroes to
  Marvel, LEGO Icons to Icons, Collectable Minifigures to Minifigures, the names the picked design
  drew), and keeps every other name as the source writes it;
  `themeKey` folds case and spacing, so "IDEAS" and "Ideas" are one theme in the
  filter (`collectThemes` shows the commonest spelling), and `tidy` strips control
  characters so no stored theme can equal the select's `NO_THEME` value. **Source**
  (LT.THEME-AUTO, the user: "lego tracker doesn't fetch the set themes automatically ... the
  official site also has the theme, next to the set number"): **LEGO.com's own en-us product
  page first, Brickset's set page for what it names none.** `parseLegoProductPage` returns
  `theme` (`legoPageTheme`: the `a[data-test^="product-overview-category-"]` links whose href
  is under `/themes/`, the `/categories/` ones are not themes, else the BreadcrumbList data's
  `/themes/` item; the first that is not the generic "Minifigures", which LEGO files an
  up-scaled figure under beside its real theme; '' for a retired set's page, which is titled
  "UNKNOWN" and has no link) and `parseBricksetSetPage` returns it from the `Theme` and
  `Subtheme` `dt` rows matched exactly. Both were checked against the real pages on 29 Dec 2026
  (the trimmed copies are `lib/fixtures/lego/product-en-us-75192.html` and
  `lib/fixtures/brickset/set-75192-1.html`, and `lib/themeSources.test.ts` reads them). A plain
  request cannot read LEGO.com (403), so only a local browser reads it: `scrapeLegoInfoViaBrowser`
  takes the theme from the en-us page it already reads for the name (no extra page), the website
  reads Brickset alone, and Gemini names a theme (the prompt's last resort, after a page-read
  theme) only on `GET /api/lego/:n`'s add path and never on the theme-only read. **Brickset 429s a
  quick run** (Cloudflare, Retry-After about 15 s; measured: 6 pages a second apart, then 16
  refusals), which used to be read as "no data" so an Update All gave only its first few sets a
  theme: `axiosHtml` now waits a Brickset 429's Retry-After once (`retryAfterMs`, cap 15 s) and
  tries again. `GET /api/lego/:n` carries `theme` and takes `?skipTheme=true`;
  `GET /api/lego/:n?themeOnly=true` (`scrapeSetTheme`) answers `{ theme }`, 404 or 502 and reads
  nothing else (LT.THEME-AUTO.FIX2: **404 only for a read that was made**, a Brickset page that
  names no theme or Brickset's own 404 for the set; a read that could not be made, with no theme
  found on LEGO.com either (the one 429 retry also throttled, a timeout, a network error, a 5xx,
  an empty body), throws `ThemeReadFailed` and is a 502, which the backfill counts as an error, so
  a throttled Brickset does not note a whole batch "no theme" for a week; `readPage` is
  `axiosHtml`'s core and also gives the status, `axiosHtml` still answers `null` to every other
  caller). **No extra reads, no rewrites:** `themeFill`
  (`src/lib/theme.ts`) adds `{ theme }` to a details write only while the set has
  none (the user's choice and an earlier lookup are never overwritten), and every
  caller passes `skipTheme` for a set that has one (`wantsTheme`: App's Update All,
  the card's info refresh, the service's `DetailsReader.set(n, needTheme)`), so an
  existing collection fills in as its details refresh normally, with no new
  Firestore read and no write for a set that already has its theme. **The backfill** (a set added
  before this, or one whose lookup failed and was marked read: `SetCard` sets
  `hasFetchedLegoInfo` even then, and the 04:00 run and the strip's Refresh now are prices
  only, so nothing else ever reads such a set's details): `useThemeBackfill`
  (`src/hooks/useThemeBackfill.ts`, rules in the pure `src/lib/themeBackfill.ts`, wired in
  `App.tsx` with `useSets`' `updateSet`, off in Demo Mode) starts 5 s after the page opens with
  its sets loaded and whenever it becomes visible again, and reads **one theme-only lookup per
  set through `lookupFetch`** (the local service's LEGO.com read on a PC, else the website's
  Brickset one, which is the phone's way; the Chrome app and the phone behave alike), 5 s apart
  (the route allows 12 a minute), 8 sets a batch, a minute between batches, only while the page
  is visible and sets are due, no `setInterval`. A set is due when it is planned or purchased,
  has no theme (a hand-picked one is a theme, and the write re-checks the set as it is when the
  answer arrives, so a pick made meanwhile is never overwritten), its details were read
  (`hasFetchedLegoInfo` not false: the card's own effect reads those and takes the theme with
  them) and the device's record (`bt.theme.tried.v2`; the v1 key of an earlier build is removed,
  `THEME_TRIED_OLD_KEYS`) has no recent try: a set no source named a
  theme for waits 7 days, a failed read 1 hour, and the batch stops at the first failed read or a
  write the server does not confirm in 10 s (offline, quota out). A found theme is one
  `{ theme }` update, no Firestore read. `scripts/theme-auto-check.cjs` (with
  `theme-auto-harness.tsx`, the real card, hook, line and select over a fake account, Edge at
  phone and PC sizes, the routes answered by the script; not in CI) checks it, including a 429
  and a refused write. The card's chip opens
  `ThemePicker` (a theme the collection uses, a typed one, or Automatic: `''`,
  so the next lookup refills it); `themeUpdate` writes only a change. **The fill says where it
  is** (LT.THEME.PHONE-MISSING: on a phone the fill's failures were only a `console.warn`, so
  "no theme" and "not tried yet" looked alike): the hook returns `{ status, start }`;
  `ThemeBackfillLineView` (`src/components/ThemeBackfillLine.tsx`, after the toolbar, not in Demo
  Mode, nothing when no set waits and nothing went wrong) shows "Reading themes: 3 of 41", "n sets
  have no theme yet" or why it stopped (`BackfillProblem`: throttled, offline, server, refused,
  save-failed, unconfirmed; words in `backfillProblemText`, `src/lib/themeBackfill.ts`), with
  **Read themes now** (`start`: drops the failed-read records, clears a refusal, runs at once). A
  refused or failed write (`saveProblem`: Firestore `permission-denied` is "refused", the rules in
  the Firebase project older than `firestore.rules`, which is synced by hand and must allow
  `theme`) stays stopped until the user presses the button, so it does not retry set after set.
  **The filter**
  (`ThemeFilterSelect`, `src/components/ThemeFilterSelect.tsx`, used in `App.tsx`,
  `aria-label="Filter by theme"`, beside the sort select) lists the themes
  of the sets the status filter shows with their counts plus "No theme yet", and is
  one memo with the status filter and the sort (`filterSetsByTheme(statusSets,
  themeChoice)`); it narrows Update All like the status filter does;
  `resolveThemeChoice` drops a theme no set carries any more. **It shows whenever the list has a
  set** (it used to wait for the first theme, so a collection whose themes were not read yet
  showed no filter at all); with no theme yet it holds "All themes" and "No theme yet (n)", and
  it stays while a theme is chosen, so the choice can be undone. The Deals view's own select
  still waits for a theme. **A stale open copy offers Reload:** an installed phone app kept in
  the recent apps keeps its old bundle for ever (the worker takes a deploy over at once, but only
  a navigation loads it), so `useStaleBuild` (`src/hooks/useStaleBuild.ts`, pure parts in
  `src/lib/staleBuild.ts`) asks `GET /api/version` when the page opens and each time it becomes
  visible (at most once in 5 minutes, no timer) and `NewVersionBar` (top of `App`) offers
  **Reload** when the commit differs (`compareBuilds`; a dev build never does). It never reloads
  by itself. A copy older than this feature has no bar: it needs one close and reopen of the app.
  `src/themeWiring.test.ts` and `src/themePhoneWiring.test.ts` read `App.tsx`,
  `ThemeFilterSelect.tsx` and `SetCard.tsx` for the wiring.
- **Deals is a view of its own with one rule** (LT.DEALS, the user's pick A from
  `docs/proposals/themes-deals/`). A planned set is a deal when its lowest tracked price
  (`getLowestPrices` limit 1, a live Clubcard price counts) is at least its percentage below
  `legoPriceHuf`: `dealInfo` / `meetsThreshold` in `src/lib/deals.ts` (pure, rounded to a
  hundredth), the set's own `dealThreshold` (`ownThreshold`) else the global one
  (`thresholdOf`). The card's green "great deal" tile uses the same rule (it was a fixed 30%);
  never add a second comparison. **Storage:** the set's own one is `LegoSet.dealThreshold`
  (null or a whole number 1 to 90; `SET_UPDATABLE_FIELDS`, `isValidSet`, the update
  `hasOnly`), written only on a change (`dealThresholdUpdate`, `{ dealThreshold: null }`
  clears it); the global one is `userSettings/{uid}.dealThreshold` (`useDealThreshold`,
  `DataBackend.subscribeDealThreshold` / `saveDealThreshold`, both optional: Drive keeps it on
  the device), saved 700 ms after the last stepper change with a merge, since the settings doc
  is shared with `priceSources` (which the rules now allow to be missing). Default 20, device
  cache `bt.deals.threshold.v1`, Demo Mode in memory. **The rules must be synced to the
  Firebase store by hand.** **Saving reaches the account even when the page goes away**
  (LT.DEAL-SAVE-PHONE: a percentage set on the phone fell back to the default): the write
  goes through `createThresholdSaver` (`src/lib/thresholdSaver.ts`, plain TypeScript with the
  page and the storage handed in), never a bare timer, because a phone that locks or
  backgrounds the PWA inside the 700 ms pause never runs the timer. It writes at once on
  `visibilitychange` to hidden, `pagehide` and when the hook unmounts or the account changes,
  still one write per change (no polling). A value the account has not confirmed is kept per
  account on the device (`bt.deals.threshold.unsaved.v1.<uid>`), sent again when the app opens
  (`resume()`), and no older stored value replaces it while it is there (`dirty()`). A refused
  save is said, never swallowed (`dealSaveError`, `src/lib/dealSaveError.ts`: a
  `permission-denied` names `firestore.rules`, which is synced by hand and the likely cause of
  a value that "falls back"): the hook's `error` shows in the Deals view and, outside it, in
  `App`'s toast; a set's own percentage reports through `DealThresholdDialog`'s `onError` on
  the card and in the Deals view (`useSets.updateSet` rethrows the backend's own error so its
  code survives). The percentage field is `type="text"` with `inputMode="numeric"`, read by
  `parseTypedThreshold` / `typedNumber` (a phone keyboard leaves "30%" or "12," in it, which a
  `type="number"` field hands back as ""). `npm run dev` plus `node scripts/deal-save-check.cjs`
  mounts the real hook and dialog over a fake backend (`scripts/deal-save-harness.tsx`) in Edge
  at phone and PC sizes (not in CI); `src/dealSaveWiring.test.ts` reads the wiring. **The view** (`DealsView`, `view === 'deals'` in `App.tsx`, the
  red Deals button beside Magazines with `countDeals`) works on `activeSets` as loaded (no
  read of its own), narrowed by the same `themeChoice` as the list; its theme select lists the
  deals' themes. It shows the deals with a red flag and the chip (`showDealChip`),
  `leftOutNote` (no lego.com price, no tracked price), "Close, not yet" (`near`, 4 at most) and
  the purchased sets' saving against lego.com (no alerts). The phone's bottom bar stays with
  no cell lit (`filter` null); a tap goes back to the sets. **The bell:** `useDealWatch`
  (`src/lib/dealWatch.ts`, per account on the device, `bt.deals.watch.v1.<uid>` and
  `bt.deals.inbox.v1.<uid>`) notes when each deal began (its `since` no longer orders the view,
  see below) and adds one bell entry per crossing; the device's first look is
  silent, a crossing caused by the user moving the percentage is silent, and a set that drops
  out and comes back counts again. `src/dealsWiring.test.ts` reads the wiring.
  **The deals read lowest price first** (LT.DEALS.PRICE-ORDER; the user, 1 Jan 2027: "lego tracker
  deals should show the lowest price at the first, and the rest in ascending order"). It
  replaces the order of the user's earlier answer 11 (newest deal first, then priority, then
  discount), so neither the time a set became a deal nor its priority orders the list now.
  `compareDeals` (`src/lib/deals.ts`) is a plain comparator on `DealInfo.priceHuf`, the deal
  price (the lowest tracked source's, a live Clubcard price counts), ascending; equal prices go
  by the bigger discount, then the set number, so the order is fixed. `dealLists(sets, sources,
  global, now)` has no `since` parameter any more (`useDealWatch` still returns `since` and
  `dealSince` exists, but nothing reads them for the order), and the near misses and the
  purchased list keep their own orders. **The cards read row by row, left to right:**
  `DealsView` draws them in `data-deals-grid`, a CSS grid (`grid-cols-1 md:grid-cols-2`,
  `items-start`), each card in a `data-deal-set=<id>` wrapper, where it used CSS columns
  (`columns-1 md:columns-2`), which fill the left column top to bottom and then the right, so
  ascending prices would have read down the left and jumped. Do not go back to `columns-*` for
  the deals. The sets list in `App.tsx` still uses CSS columns (its own order, not changed).
  Specs: `deals.test.ts` ("the Deals order"), `DealsView.test.ts` (card order and the grid
  classes), `dealsWiring.test.ts`; `scripts/deals-check.cjs` checks the reading order in Edge.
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
  15-entry cap in step with `MAX_SOURCES` (`MAX_PRICE_SOURCES` in
  `PriceSourcesEditor.tsx`, the editor on the Settings page, which was the Price Sources
  modal: its cards, Teach and Reset Defaults are unchanged).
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
- **A PC's local service is the website's scraper when it runs** (the retired
  Electron desktop app used to be, until LT.FIRESTORE-QUOTA.FIX-9 removed its
  side: the claim queue `firestoreChannel` shared with the Drive mailbox, the
  heartbeat writer and the page's `runDesktopRequest`). The service writes a
  heartbeat (`desktopStatus/{uid}`); the website hands "Update all" and card
  refreshes to it as `refreshRequests` docs, and the service claims and runs
  them (`useDesktopWorker`, `src/lib/desktopWorker.ts`, `service/worker.ts`).
  **The website never watches the heartbeat**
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
  website's hand-off (the claim side is the service's, `service/worker.ts`).
  Change the protocol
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
  (`dailyRequestId` / `dailyRunAction`, run by `service/refresh.ts` only: the
  page has no scheduler), so several PCs signed in to one account run it once,
  not once each; `dailyRunAction`'s 30-minute retry (`DAILY_RETRY_MS`) is that
  service's.
- **The local service is the website's scraper too** (CHROME.LT.WORKER,
  Firestore only, no Drive): `service/worker.ts` writes the same heartbeat
  every 4 minutes (`HEARTBEAT_MS`) and reads the account's pending `refreshRequests` every
  60 s (`POLL_MS`; REST has no listener; userId and status, equality only, so no
  composite index; 15 s was 5,760 reads a day, 11.5% of Firestore's free
  50,000, so the poll stays below the 90 s claim wait and no faster).
  `RefreshJob.runRequest` claims one only when its turn
  in the one-browser queue comes (a single write on the version it read,
  the REST form of the transaction), so a busy service lets the website
  fall back at 90 s like a busy desktop. **A poll reads every pending request
  there is, so a stale one costs a read every poll for ever:** `closeStale`
  (`service/worker.ts`, LT.REFRESH-STRIP.429) ends a pending request too old to
  claim as `cancelled` (version precondition, so a request another side just
  claimed is left alone; at most `CLOSE_AT_MOST` = 50 a poll; the day's `daily-`
  ids are left to `service/refresh.ts`), which an idle poll then reads as 1
  read. Measured exhaustion times and the reasoning are in
  `docs/reports/firestore-quota.md` section 11. Details go through
  `setDetailsViaBrowser` / `minifiguresViaBrowser` / `scrapeSetImages`
  (the routes' browser path) and `detailsRefreshWrites`
  (`src/lib/detailsRefresh.ts`, shared with App), and set writes keep to
  `SET_UPDATABLE_FIELDS` because the service account is not held to the
  rules. A fixed-id 04:00 request it claims (another PC's, or an old desktop
  app's) is recorded as the day's run. The heartbeat cannot say which one is online, so the
  website's hand-off messages say "on your PC".
- **A card's lookup says how it ended** (LT.PHONE.LOOKUP-FEEDBACK; the user: "it might be
  working after all, there is just no feedback if the lookup failed in general or if the
  lookup didn't yield any results"). The relay itself was checked on the PC and is not broken in code
  (the service ran with its account and no stale or unrun request; the probable cause of "not
  relaying" was the tray's Exit stopping `lt-prices`, so no heartbeat was written and the phone fell
  back silently). A card's details and prices lookups used to end with no word: anything but `done`
  fell back to the website's route, a lookup that found nothing looked like one that worked, and a
  failed one only set a flag. Now `SetCard` keeps one note per card (`lookupResult`, cleared when
  the next lookup starts or on Dismiss, drawn under the header row by `LookupNoteView`,
  `src/components/LookupNoteLine.tsx`, `data-lookup-note`, `data-tone` ok / empty / warn / error,
  `role="alert"` only for an error) saying which of these happened: the PC did it and found data
  (green), the PC did it and found nothing (grey), a PC was not used and why while the route that ran
  instead found data (amber) or nothing (grey) or failed (red), or nothing could be done (red). **The
  words and the sorting are one pure module, `src/lib/lookupFeedback.ts`** (`lookupNote`,
  `whyNoPc`, `pcResultNote`, `detailsRoute`, `pricesRoute`, `failedRoute`; a 404 is "nothing", an
  answer, not a failure; no dash in any text, a spec checks it). **The hand-off keeps its reason:**
  desktop-kit's `delegate` answers only done / failed / unavailable, and "unavailable" is five things,
  so the card's path is `delegateReported` (`src/lib/desktopWorker.ts`, the same protocol on the kit's
  own helpers and this app's timing, returning a `RelayReport`: `no-pc`, `not-sent`, `no-claim`,
  `cancelled`, `failed`, `timeout`, `lost`, `unknown`, with the service's error text and its
  `result`). The cancel the page writes itself after the 90 s claim wait fires its own listener with
  `cancelled`, so `cancelledHere` turns that into `no-claim`. `useDesktopWorker` returns
  `delegateReport` beside `delegate` (the outcome alone, which Update All and `handleBatchRefresh`
  keep); `App` hands the cards `cardRelay` (`delegateReport`, or the Drive backend's
  `delegateRefresh`, a bare outcome that `reportOfOutcome` turns into a report with reason
  `unknown`) as `cardDelegate`. **A heartbeat read that failed is said, not read as "no PC":**
  `readDesktopSeen` still answers null, but `watchDesktopSeen`'s `onProblem` keeps the error code,
  and `reportWhenOnline` puts it in the `no-pc` report, so a stale deployed `firestore.rules` (no
  `desktopStatus` block: `permission-denied`) shows as "Could not check whether your PC is online
  (permission-denied: the rules in your Firebase project may be older than firestore.rules)", and a
  request refused the same way as "could not be sent". **What the PC found** is the finished request's
  `result` (`RequestResult`: `sets`, `found`, `nothing`, `failed`, and for prices `quotes` and
  `sources`), written by `service/refresh.ts` `finishRequest` beside `done` from a `RunTally` that
  `detailSets` and `priceSets` fill per set (found: a write was committed; nothing: the pages named
  nothing for the set, or no shop has a price; failed: the read threw or the batch gave no answer for
  it), for a `details` or `prices` request only (`all` is two steps over different sets, a failed or
  stopped request has none). **No rules change is needed:** the service account is not held to the
  rules, nothing updates a finished request (the website deletes it), and an older service that
  writes no result is taken at its word ("Your PC finished the lookup"); `readRequestResult` trusts
  only whole counts. Editing `service/*.ts` restarts the lt-* services (do it between lookups).
  Specs: `lookupFeedback.test.ts`, `LookupNoteLine.test.ts`, `desktopWorker.test.ts`
  (`delegateReported`), `useDesktopWorker.test.ts`, `service/refresh.test.ts` (the result),
  `lookupFeedbackWiring.test.ts` (reads `App.tsx`, `SetCard.tsx` and `service/refresh.ts`).
- **A phone or a tablet never has the local service, so the page does not look for it or talk
  about it there** (LT.PHONE.SERVICE-LINE-HIDE; the user: "the local service is not running on this
  PC text should not be shown on the mobile"). One pure rule, `isPhoneDevice` (`src/lib/device.ts`,
  `onPhoneDevice` reads the browser): Chromium's `userAgentData.mobile`, a mobile user agent
  (Android, iPhone, iPad, iPod, "Mobi"), an iPad that sends the Mac agent (`MacIntel` with touch
  points), or a touch-only device (`pointer: coarse` and no `any-pointer: fine`) that is not a
  Windows or ChromeOS agent. **By the device, never the window's width**: the Chrome app on a PC in
  a narrow window keeps the text (it acts exactly like the desktop app did), and so does a Windows
  tablet with no mouse, which can run the service. On a phone `App` keeps `refreshServiceOn` and
  `useLocalBrowser`'s watch off (no health check of 127.0.0.1 every minute, which a phone could
  only answer with its own address), and the two components say nothing by themselves through their
  `phone` prop (default `onPhoneDevice()`): `ServiceRefreshPanel` returns nothing (its
  `notHereLine`, "not running on this PC"), and `TeachSourcePanel` returns nothing (its Gemini note
  and its "The local service is not running on this PC" error both name the PC). A PC keeps every
  line as before. Specs: `device.test.ts`, `ServiceRefreshPanel.test.ts`,
  `TeachSourcePanel.test.ts`, `phoneServiceWiring.test.ts` (reads `App.tsx`). A new line about the
  local service or "this PC" needs the same check, not a width breakpoint.
- **The website is an installable app (PWA), on pwa-kit** (`C:/git_personal/pwa-kit`,
  linked as `file:../pwa-kit`): `pwa.config.ts` states the manifest and the
  three quick actions the user picked (Track a set, Log a purchase, Refresh
  planned prices; `src/lib/quickAction.ts` reads the query each opens, once,
  in `App.tsx`); the Vite plugin writes `manifest.webmanifest`, adds the head
  tags and bundles `src/sw.ts` into `sw.js` with the build's file list for
  the precache (no hand-written manifest or worker in `public/`: the plugin
  stops the build if one returns). Icons are in `public/icons/` (Glim the Ghost on an
  app tile, baked with `docs/design/logo-minifigs/make_icons.py`, which also
  wrote the retired desktop app's `desktop/icons/<size>.png`). Navigations are
  network-first with the cached `index.html` offline; `/api/` and other
  origins are never touched; updates take over at once (`update: 'auto'`). The
  worker is registered on the production website only (`src/lib/pwa.ts`), not
  in dev.
- **The installed Chrome app has a tray icon from desktop-kit's local service**
  (`src/lib/trayService.ts`, `useTrayService`; off in Demo
  Mode). Its menu is the retired desktop tray's: Open, Refresh prices now and
  Settings... (quick actions: `/?filter=planned&refresh=prices` and
  `/?open=settings`, which opens the Settings view; `open=storage`, the retired
  storage dialog's, is kept as an alias for a menu an older page posted), Start with Windows (the
  service's own start at sign-in, not the app's) and Quit (`window.close()`).
  The tooltip is `storageLine` (`src/lib/storageSummary.ts`). pwa-kit 0.6.0's
  `connectService` drops fields it does not know, so the page posts `status`
  and `menu` to `/tray/lego-tracker` itself; keep both in step with
  desktop-kit's `MENU_TOKEN`. The app's name there (`TRAY_APP_NAME`) is the
  service's key for it, the `app` field of `desktop-kit.app.json`
  (`lego-tracker`; its tray name "Brick Tracker" is not the key): a page that
  names another route gets a 404 and the tray never links it, so it shows no
  Exit. `trayService.test.ts` reads the JSON file and holds the two equal.
- **Automatic refresh is the local service's alone**, daily at 04:00 local
  (`lt-prices`, `service/refresh.ts`). The page has no scheduler any more (the
  one in `App.tsx`, gated on `isDesktopApp`, went with the Electron app,
  LT.FIRESTORE-QUOTA.FIX-9). The web app refreshes only when asked, so it does
  not spend Gemini quota per open tab.
- **The services stop cleanly on the tray's Exit** (DK.TRAY.EXIT.LT-CHECK; the host aborts each
  service's signal, then calls `stop()`; the service process itself runs on). **Prices:** a run cut by
  the signal throws `StoppedError` (`service/refresh.ts`) and is recorded as `LastRun.outcome`
  `'stopped'` (not `'failed'`: no warning, no failure streak; `lastRunLine` words it like `'skipped'`).
  A browser closed under a read answers empty, so `priceSets` checks the signal again after the read
  and writes nothing for it (an empty answer would be stored as the set's prices and a priceless
  history row). A stopped claim is written `cancelled` with no error (the page maps that to
  `unavailable` and falls back quietly), and a stopped daily run keeps `missedDaily` and releases its
  `daily-<uid>-<day>` claim (`claimDaily` also takes a leftover `cancelled` one), because a `failed`
  day request makes the kit's `dailyJobAction` wait 30 minutes and the host marks the day done: the
  reopened app would skip the day. `service/refreshStop.test.ts` holds it. **Backup:** the kit's
  backup writes only through atomic files and checks the signal before it writes at all, so a cut run
  leaves the folder as the last good run left it and does not mark the day done; the next start
  makes the copy at once (`service/backupStop.test.ts`, the real kit over a Firestore stub). Known in
  the kit, not changed here: a cut run is recorded `failed` ("This operation was aborted") not
  stopped, and `rotateDailyBackup` copies `state-<day>.bak` with a plain `copyFile` (not atomic) and
  skips a day whose file exists, so a process killed inside that copy leaves a half file for the day.
  **Drive backend:** a refresh batch left in the outbox by a closed window is not replayed: an unsent
  one is dropped when the page opens, a sent one is taken back from the folder on the first poll
  (nobody waits for its reply, and the website may have done the work itself); other unsent batches
  go out under their own id, which the desktop applies once.
- **The lt-prices service counts its own Firestore reads**
  (LT.REFRESH-STRIP.429, `service/readMeter.ts`): `createFirestoreRest`'s
  `onRead` hook reports each answered read by collection (a get is 1, found or
  not; a query one per document, or 1 when empty; a refused call not counted),
  the meter keeps them per quota period (it starts again at each reset, with
  `nextQuotaReset`), `/status` carries them as `reads`, and the service logs the
  tally when the quota runs out. It counts what this service asked for, not
  Firestore's bill (the website, other PCs and other apps in the project are not
  in it). Any new read path in `service/` goes through `FirestoreRest`, so it is
  counted without more code.
- **A deployed copy says which commit it is** (LT.REFRESH-STRIP.429): the page
  shows `Build <short hash>, <time>` at the foot of the main view
  (`BuildMarker`, `LiveBuildMarker`) and as the Version row of Settings' Data source
  card (the retired `WebStorageDialog`'s), from `__BUILD_COMMIT__` / `__BUILD_TIME__` that
  `vite.config.ts` defines at build time (`commitFromEnv` in `lib/buildInfo.ts`:
  Vercel's `VERCEL_GIT_COMMIT_SHA`, else `GITHUB_SHA`, else the checkout's
  `git rev-parse HEAD`; a dev server says `dev`). `GET /api/version` (no-store,
  in `lib/server-api.ts` so Vercel and `server.ts` both have it) answers the
  commit the server was deployed from, and `compareBuilds` marks a page whose
  bundle differs from its server (a stale installed copy), never a dev build.
  Check a deployment against origin/main by comparing that hash with
  `git rev-parse --short origin/main`. Keep it in step with a new hosting
  environment's variable in `commitFromEnv`.
- **A purchased set (`status: 'ordered'`) is never priced.** One rule,
  `needsPriceRefresh` (`src/lib/priceRefresh.ts`, with `setsToPrice`,
  `dailyTargets` and `requestTargets`), behind every price read: the service's
  daily, Refresh now and request runs (`service/refresh.ts`, whose counts and
  `lastRun.sets` cover only the sets it priced), `handleBatchRefresh` in
  `App.tsx`, and the card (`SetCard` shows what was
  paid, no price-refresh control). Only a `prices` request drops purchased
  ids; `details` and `all` keep them for the details phase (LEGO info, image,
  figures), and their price phase filters again. The service's 04:00 run
  covers the account's planned sets, not a view. The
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
  above the bar. **The bar has a fourth cell, Magazines** (LT.PHONE.SETTINGS.MAKE, the
  user: "bottom bar"): `StatusFilterBottomBar`'s optional `magazines` prop adds it
  (`data-tab-magazines`, lit red in the Magazines view; the nav's label is then "Sets
  and magazines"), and the header's Magazines button is `max-md:hidden`. It is a
  cell, not a filter segment: the filter state has three values and the toolbar's PC
  switch keeps three buttons. **The bar now shows in every view** (`main` is padded
  for it always); outside the sets list no status cell is lit (`filter={null}`) and a
  press of one goes back to the sets with that filter (`chooseStatusFilter`). A new
  bottom-fixed element needs the same lift. `scripts/phone-bottom-menu-check.cjs`
  checks both widths in Edge (Demo Mode, not in CI).
- **Settings is a view of its own** (LT.PHONE.SETTINGS.MAKE, the user's pick A from
  `docs/proposals/lt-settings/`: "a gear opens one scrolling Settings page", a view like
  Magazines and Deals, `view === 'settings'`, address `/settings`). It took over what
  crowded the header: the display-currency select, the data-source select, the Sources
  button, Sign out / Exit Demo, the Price Sources modal, the storage dialog
  (`WebStorageDialog`, gone) and the round Looks button with its popover. **The header
  has no select or Sources button on any size now** (the user: the selects and Sources
  leave the bar on the PC too; Sign out lives only inside Settings); its right side is
  Magazines (not below 768 px), Deals, the bell and the gear (`aria-label="Settings"`,
  `aria-pressed`, red while Settings is open, a second press goes back to the sets).
  `SettingsView` (`src/components/SettingsView.tsx`; the cards are hook-free and tested by
  calling them, `SettingsView.test.ts`) lists its cards in this order, which is also the
  phone's one column (`SETTINGS_SECTIONS`, with a row of jump chips): **Data source**
  (the `data-source` select, shown when `canChoose` and not in Demo Mode, with its
  `preference` kept by `writeSourcePreference` as before, plus the storage facts under it:
  `data-storage-facts`, the old dialog's rows: sets, prices refreshed, connection, Firebase
  project, version), **Display currency** (`display-currency`, still `legoDisplayCurrency`),
  **Deal percentage**, **Looks** (`LOOKS` in `src/lib/looks.ts`, a `role="group"
  aria-label="Looks"` of `data-look` buttons; the choice is still per device,
  `brickTrackerTheme`; the user: "Move it into Settings and drop the round button"),
  **Price sources** (`PriceSourcesEditor`, `src/components/PriceSourcesEditor.tsx`: the
  modal's body moved as it was, all the cards on the page, the user's Q9; it calls
  `useServiceGemini` itself) and **Account**. From 768 px the grid has two columns, the
  small cards left and the long price sources right (explicit rows, so the left cards keep
  their own height); a phone has one column. **Nothing moved in storage and no rules
  changed:** price sources are still `userSettings/{uid}` through `usePriceSources`, the
  source preference is still per device, and no new field exists. **The deal percentage
  is edited in two places on one value** (the user's Q5): `App` calls `useDealThreshold`
  once and hands the same `dealThreshold` / `setDealThreshold` / error to the Deals view's
  stepper and Settings' (both labelled "global deal percentage"); never a second hook
  instance, or two savers race. A refused save shows in the view that is open and, outside
  both, in `App`'s toast (`!showDeals && !showSettings`). **The tray's Settings... item and
  the quick action `/?open=settings` open this page** (`readQuickAction`'s `settings`; the
  old `open=storage` is an alias) and work signed out like Magazines. `scripts/settings-check.cjs`
  (Demo Mode, Edge started by Playwright over its pipe, phone and PC widths, against `PORT=3151
  VITE_GOOGLE_CLIENT_ID=<dummy> npx tsx server.ts`; not in CI) checks the gear, the addresses
  with Back and Forward and direct loads, the cards, the two columns, the bottom bar's fourth
  cell, no sideways scroll and the Exit Demo, and writes `docs/screens/LT.PHONE.SETTINGS.MAKE/`.
  Specs: `SettingsView.test.ts`, `settingsWiring.test.ts` (reads `App.tsx` and `main.tsx`),
  `viewRoute.test.ts`, `quickAction.test.ts`, `StatusFilterBar.test.ts`.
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
  `view` state in `App.tsx`, address `/magazines`) from the header's Magazines button
  (the phone's bottom bar has it as a cell instead), a shelf per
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
  checks the view in Edge (Demo Mode, not in CI). **A phone says why its list is
  empty** (LT.PHONE.MAGAZINES-EMPTY; the user: "magazines don't show any
  magazines"). The real cause was that the deployed website was built without
  `VITE_BRICKBUDGET_FIREBASE_CONFIG` (the bundle's reader folds to `null`, so
  `BRICKBUDGET_CLOUD` is null, the cloud path never runs and the view fell to source
  `none` with "this device has no copy of them", the PC's words). The source rule
  is one pure module, `src/lib/magazineSource.ts` (`pickMagazineSource`,
  `emptyMagazinesNote`, `CLOUD_SETTING`; the types `MagazineSource` and `CloudState`
  live there and `useMagazines` re-exports them): a connected copy whose read failed
  (`cloudError`) is `none`, never `checking` for ever. `emptyMagazinesNote` words
  each reason, by the device (`MagazinesView`'s `phone` prop, default
  `onPhoneDevice()`, never the window width): no connection details in the build
  (it names the setting in a `<code data-magazines-setting>`, the website's hosting
  needs it and a new deploy), nobody connected (Connect BrickBudget), connected but
  unreadable, and connected with an empty copy (it shows "Connected as <account>"
  and Disconnect, since the wrong Google account is the usual reason). **The PC
  keeps its own words exactly** (the Chrome app acts like the desktop app).
  **A phone does not ask `127.0.0.1`** (it is the phone's own address; the hook's
  `load` sets `asked` without `fetchMagazineCatalog` and starts no 10 minute poll), so
  the synced copy is the list at once. **An empty answer from the browser's own cache
  is a failed read, not "no magazines"** (`issuesPart`, `src/lib/brickBudgetCloud.ts`;
  the issues listener has `includeMetadataChanges`, the cache is memory-only and
  Firestore raises exactly that empty cache answer when the device is offline); the
  server's answer, empty or not, replaces it. Specs: `magazineSource.test.ts`,
  `brickBudgetCloud.test.ts`, `MagazinesView.test.ts`, `magazinesPhoneWiring.test.ts`.
- **The Scanner names the collectible minifigure in a box, on a phone only** (LT.SCANNER.MAKE; the user: "a scanner
  that checks the codes on the boxes and shows which minifig is in the box / it should only be available in the pwa of
  lego tracker, as a new menu in the bottom bar called Scanner"; the research is `docs/reports/minifig-scanner-research.md`).
  **PWA-only by the user's choice** (`docs/parity/LT.SCANNER-parity.md`: no parity item): the bottom bar's fifth cell
  (`scanner` prop of `StatusFilterBottomBar`, `data-tab-scanner`) and the view `/scanner` exist only when `onPhone`
  (`isPhoneDevice`, by the device, never the width); `shownView` (`src/lib/viewRoute.ts`) gives a PC the sets for
  `/scanner`, and the header and the toolbar switch never have it. `ScannerScreen` is lazy-loaded. **What a code
  says** (pure, `lib/minifigCodes.ts`, shared by the server, the seed script and the page): only the large Data Matrix
  on a cardboard box (Series 25 later runs onward) names the figure, as its first seven-digit field, with the factory as
  the 4th character of the five-character field (S = Czech Republic, UK and EU boxes; R = Mexico, US and Canada);
  `readScan` also takes a typed `6652344`, `6652344S` or `6652344 S`, and 8, 12 or 13 digits alone are the product
  barcode, which names the series only (`SERIES_BARCODES`, the verified pairs only) and lists its figures, never one.
  `lookupScan`: one figure (with `factoryMismatch` when the box's letter differs from the table's), **candidates when
  two figures hold the number (never one guess)**, not in the table, series, unknown barcode, unrecognised (foil bags
  and the small Data Matrix carry no figure code). The words are `src/lib/scannerResult.ts` (no dash, a spec checks it)
  and always show the table's source and date. **The table** (the user: "storing the data in firebase is probably
  better then the json solution"): `minifigCodes/{uid}/series/{seriesId}` in Firestore, one document per series, owner
  only (`firestore.rules`, **synced to the Firebase store by hand**; until then the page says the account refused and
  uses the device copy), read through `src/data/minifigCodesStore.ts`; seeded from `lib/minifig-codes-seed.json`
  (le0pard/lego-scanner, MIT, its notice in `lib/minifig-codes-NOTICE.md`, rebuilt with `npx tsx
  scripts/make-minifig-seed.ts`), which is loaded lazily and whose newer codes are added on a read; a device copy
  (`bt.scanner.codes.v1.<uid>`, 12 h) saves the read; Demo Mode and Drive have the seed and the device copy only.
  **The automatic update** (the user: "if a scan failes it should check the trusted sources and update the codes"): a
  figure code the table lacks asks `GET /api/minifig-codes/sources` (`lib/server-api.ts`, fixed GitHub addresses,
  `maxRedirects: 0`, no key, one read an hour per instance, a failure kept 10 minutes, 502 unless both sources were
  read), which answers only the codes **both** le0pard/lego-scanner and littleGex/minifig-scanner list for the same
  figure (`combineSources(..., 'agreed')`); `addNewCodes` adds and never removes or renames, the account is read again
  before the write, and the code is looked up again. At most one check an hour per device and a code still missing
  waits 24 h (`bt.scanner.check.v1`, `src/lib/scannerTable.ts`). littleGex's `series.js` is JavaScript: it is turned
  into JSON by a small tokenizer (`littleGexToJson`) and never evaluated. **The camera** (`src/lib/barcodeReader.ts`):
  the browser's BarcodeDetector only when it lists `data_matrix` (Android Chrome), else barcode-detector's ponyfill over
  zxing-wasm (iPhone Safari), both pinned exactly, the .wasm bundled through Vite's `?url` (never a CDN); a photo and
  the typed code are the fallbacks, and every camera state has its words (`CAMERA_PROBLEM_TEXT`). Specs:
  `lib/minifigCodes.test.ts`, `lib/minifigSources.test.ts`, `src/lib/scannerTable.test.ts`,
  `src/lib/scannerResult.test.ts`, `src/lib/barcodeReader.test.ts`, `src/scannerWiring.test.ts`,
  `StatusFilterBar.test.ts`, `viewRoute.test.ts`; `PORT=3152 VITE_GOOGLE_CLIENT_ID=<dummy> npx tsx server.ts` plus
  `node scripts/scanner-check.cjs` checks the phone and the PC layouts in Edge (Demo Mode, a fake camera, the typed
  code; not in CI) and writes `docs/screens/LT.SCANNER.MAKE/`.
- **The Electron desktop app is retired** (CHROME.RETIRE): `desktop/`, its
  installer, updater, packaging and desktop-only sign-in are gone, and so is
  `--mode desktop`. The local service (`service/`, on desktop-kit's host) is
  the local browser. It reuses `registerApiRoutes`, passing `{ scraper }` to
  swap Gemini for Playwright in the price routes; do not fork the routes.
  Scraper launch settings (staged Chromium, headed off-screen,
  `locale: 'en-US'`) each fix a real block; see `service/kitScraper.ts`
  before changing them. The page code that read the old Electron bridge
  (`window.legoTrackerDesktop`, `isDesktopApp`) is removed
  (LT.FIRESTORE-QUOTA.FIX-9; see "Retired" under Architecture).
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
  website uses `VITE_PUBLIC_APP_URL`, else its own origin, so self-hosted
  copies link to themselves. Never hard-code a domain again.
- **Demo Mode is curated data** (`src/demoData.ts`): Brickset image URLs
  (LEGO's old image CDN is gone), dates relative to today, generated price
  history (`demoPriceHistory`), and the built-in `/registry/demo`
  (`RegistryView` never touches Firestore for it). It must never show anybody's
  real data.
- **The intro and setup guide is GitHub Pages from `docs/`** (`index.html`,
  `shots/`, `.nojekyll`). Screenshots come from Demo Mode via
  `node scripts/capture-docs-shots.cjs` against `npm run dev`; re-run it after
  visible UI changes, and keep the setup guide in step with `.env.example`,
  `firestore.rules` and the services' setup.
- **Firebase config and rules deployment live in their own Firebase store**,
  not in this repo. The absence of `firebase.json` / `.firebaserc` here is
  deliberate, so do not add one or try to wire up `firebase deploy`. The
  in-repo `firestore.rules` is the readable source of record; edits to it have
  to be synced to the Firebase store to take effect. There are no rules tests
  yet; `security_spec.md` documents the intended invariants.
- **Client Firebase config** resolves in `src/lib/firebaseConfig.ts`:
  `VITE_FIREBASE_*` env vars, else a gitignored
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
