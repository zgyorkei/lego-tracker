# Brick Tracker

**[Introduction, features and the full setup guide](https://zgyorkei.github.io/lego-tracker/)**: what the app does, how the website, Firebase and the desktop app fit together, and how to run your own copy.

Brick Tracker is a comprehensive web application designed for Lego enthusiasts to meticulously manage and track their Lego collections. With this app, you can seamlessly plan future purchases, keep an eye on current market prices from various sources, track your actual purchases including detailed currency exchange calculations, and even check off the minifigures you own!

## Features

- **Dashboard View**: View your collection categorized by status (Planned, Purchased, or All).
- **Price Tracking**: Fetch current market prices using custom URL templates for various global online stores. Price sources are saved to your account, so every device uses the same list. BrickLink always reports the cheapest New listing that is sealed or complete, never incomplete lots. Prices refresh when you ask, and the local price service (`lt-prices`) refreshes them every day at 04:00. Only planned sets are priced: a purchased set's market price is never fetched (its stored price history stays, and its LEGO details still refresh).
- **Official LEGO Data**: Retrieves the official price and image of Lego sets by their set number. Contains logic to bypass images or cache errors.
- **Purchase Tracking and Analytics**: Track how much you spent on Lego sets manually. If purchased in a different currency, the app fetches the historical exchange rate on the date of purchase.
- **Priority**: Choose low, medium or high when you add a set, and change it later by tapping the priority badge on the card's picture.
- **Edit a set**: Every card has a pencil button ("Edit set"), the same on the phone and on the PC. It opens a form with the set's current values: its number, name, theme, priority, and, for a planned set, the deal percentage ("Use the global percentage" or "This set only") or, for a purchased set, the quantity. Save writes only what you changed, in one update; Cancel, Escape and a save with nothing changed write nothing. Changing the number reads the set's details again (for a different set, the old set's name, picture, prices and figures start over; the price history of the old number stays with the card). In Demo Mode edits stay in the page only.
- **LEGO Theme filter**: Every set carries its LEGO theme (Star Wars, IDEAS, DC / Batman, Marvel, Creator 3-in-1, Icons ...), read from its Brickset page the next time its details refresh, and shown as a chip on the card. A "Filter by theme" menu beside the sort menu narrows the list to one theme, with the number of sets in each, and combines with All / Planned / Purchased and the sorting. DC and Batman are one theme, and Creator 3-in-1 stands on its own. Tap the chip to choose another theme or type your own: your choice is kept, and Automatic goes back to Brickset's. (Not to be confused with **Looks**, the colour schemes below.)
- **Deals**: The red Deals button in the header (with the number of deals now) opens a view of the planned sets whose lowest tracked price (a running Clubcard price included) is at least your percentage below the lego.com price, each with its discount. Set the global percentage with the stepper at the top (1 to 90, 20% to start); tap the deal chip on a card to give that set its own percentage, which overrides the global one for that set only and can be set back to the global one. The card's green "great deal" tile follows the same percentage. Sets without a lego.com price or without a tracked price are left out, with a note of how many; the theme filter works there too; near misses are listed under "Close, not yet", and purchased sets show what you saved against lego.com. A planned set that becomes a deal appears once in the bell (again if it drops out and comes back). Both percentages are saved to your account.
- **Sorting Options**: 
  - Priority (High to Low, Low to High)
  - Date Added (Newest to Oldest)
  - Set Number (Ascending and Descending)
  - Set Name (A-Z, Z-A)
- **Minifigure Checklists**: For sets that contain them, access a flip-card interface showing a minifigure checklist. Mark which ones you want and which ones you've acquired.
- **Price History**: Each card can expand a chart of the lowest tracked market price over time, built from the price-history recorded on every refresh.
- **Gift Registry**: Build a shareable wishlist and send the link to friends and family. Recipients do not need an account: they can view the sets, see the best current prices, and reserve a gift so nobody buys the same thing twice.
- **Planned Sets API**: Publish every planned set as JSON for another application to fetch. On the Planned filter, click **API**, then **Create API Link**. The published list re-syncs automatically whenever your planned sets change while the app is open. See [Planned Sets API](#planned-sets-api).
- **Installable app**: On Android, ChromeOS and Googlebooks (and desktop Chrome), install the website from Chrome's menu ("Install app" / "Add to home screen") for its own icon and window. When the local price service (`lt-prices`) is running on a PC, refreshes started on any device are done there, without AI.
- **Settings**: One page behind the gear in the header (address `/settings`) holds what used to crowd the top bar: where your sets come from (with the connection facts), the display currency, the deal percentage, the Looks, your price sources and Sign out. Every view has its own address (`/`, `/magazines`, `/deals`, `/settings`), so Back returns to your sets. On a phone Magazines is the fourth cell of the bottom bar.
- **Looks**: Switch between multiple aesthetic looks inspired by iconic Lego variants (Classic Space, Star Wars, Ninjago, Hidden Side, Bionicle, etc.). Pick one in Settings, under Looks!
- **Demo Mode**: Give users a test drive of the application features without having to sign in with their Google account. This mode works purely on the client-side with mock data and enforces read-only operations across the app.
- **Secure Authentication**: Log in seamlessly with Google Authentication using Firebase. All user data is secured via Firebase Firestore Rules.

## Installation & Setup

1. **Clone the repository:**
   ```bash
   git clone https://github.com/zgyorkei/lego-tracker.git
   cd lego-tracker
   ```

2. **Install dependencies:**
   Ensure you have Node.js and npm installed.
   ```bash
   npm install
   ```

3. **Configure Environment Variables:**
   - Copy `.env.example` to `.env` (or set the variables locally).
   - Ensure the Gemini API key is mapped accordingly for fetching external Lego data.
   - For Firebase: use `set_up_firebase` from AI Studio, or configure `VITE_FIREBASE_*` credentials manually to hook the application up to your database.

4. **Run Development Server:**
   ```bash
   npm run dev
   ```
   The application will become available at `http://localhost:3000`.

## Scripts

| Command | Purpose |
|---|---|
| `npm run dev` | Express + Vite middleware dev server on port 3000 |
| `npm run build` | Production client build into `dist/` |
| `npm run typecheck` | `tsc --noEmit` (strict mode) |
| `npm run lint` | ESLint |
| `npm test` | Vitest unit tests |
| `npm run app` | Opens the Vercel site as a Chrome app window (Edge when Chrome is absent), through `pwa-kit/browser`. Set `BRICK_TRACKER_APP_ID` (from chrome://apps) once installed, else `BRICK_TRACKER_URL` overrides the site address |
| `npm run pwa-kit:refresh` | After pwa-kit changes: builds and re-packs `../pwa-kit` into `vendor/`, then run `npm install` and commit `vendor/` and the lock (Vercel clones only this repository, so pwa-kit is vendored as a tarball) |

Install as a Chrome app: open the site in Chrome, menu, Cast, save and share,
Install page as app. Sign-in (Firebase browser flow) and offline reading are
the site's own and do not change.

### Built-in price sources

BrickLink, kocka.hu, kockaaruhaz.hu, Tesco and alza.hu are read by the app's own
code, not from a URL template and not by Gemini (the editor locks their fields).
Each finds a set by its number and shows the shop's own price in forints, with
the product page as the link:

- **kocka.hu** and **kockaaruhaz.hu**: the shop's search, read with plain HTTP
  (`lib/kocka.ts`, `lib/kockaaruhaz.ts`).
- **Tesco**: the shop's search page (`lib/tesco.ts`), read in a local browser only.
- **alza.hu** (`lib/alza.ts`): read in a local browser only (the local service
  behind the Chrome app). Cloudflare refuses a plain HTTP read and alza.hu's
  robots.txt forbids its search and `/api/`, so the source never searches: it
  reads the shop's LEGO category listing
  (`https://www.alza.hu/jatekok/lego/18851136.htm`, about 930 products in about
  40 pages) once, a page at a time, 1.5 s apart, and finds each set there by the
  product code `LO<set number>`. The listing is kept for 30 minutes, so the
  sets of a run, and a card refreshed soon after, share one read. Each set found
  there has its product page remembered (`lib/alzaFileMemory.ts`, the file
  `alza-products.json` in the data folder of `lt-lookup` and of `lt-prices`, so
  it survives a restart), and a later lookup, such as a single tile refresh or
  the 04:00 run, reads just that page (1.5 s after the last read) instead of
  walking the listing again, which takes a couple of minutes. The page counts
  only when it still shows exactly that set (code `LO<set number>`), new, in
  stock ("Raktáron") and priced in forints, with the price box agreeing with
  the page's data; otherwise the remembered page is dropped and the listing is
  read as before. The price is the current price
  with VAT, a sale price when the page or card shows one. A set that is not listed, is
  not in stock (sold out, pre-order, or only an opened box) or whose code is a
  different set gets no price, never a near match. A page that is not the
  listing (a bot check, an error page) stops the whole read, and it is not
  tried again for 15 minutes.

The website cannot read Tesco or alza.hu: it keeps the quote a local browser
last found. The two services that read shops in a browser, `lt-lookup` and
`lt-prices`, load `lib/alza.ts` when they start, so after this change switch
each off and on again (`services off`, then `services on`, as in the next
section; a `reload` does not restart a running service).

### Local services (the Chrome app's backup and price refresh)

Two services of desktop-kit's local service host read the account's Firestore
data, and both find it the same way (`service/firestoreTarget.ts`):

- `lt-backup` (`service/backup.mjs`) copies the account's data to this PC every
  day at 05:00.
- `lt-prices` (`service/prices.mjs`) is the 04:00 price refresh and Refresh now,
  on the machine that holds the app's lease. It also answers the website's
  refresh requests. It reads the prices of planned sets only: a purchased set
  (status `ordered`) is skipped by every run, and its run counts leave it out.

With no shared lease entry for the app, they read Firestore with a service
account key file you point them at through two environment variables on this PC
(user variables, never in a repository). **A PC whose lease is `solo` needs only
these two variables**: no `desktop-kit-service lease app add` and no Firestore
lease, so the other apps' leased services (brickbudget, rawe-ceek, smakmal) are
left as they are.

| Variable | Value |
|---|---|
| `BRICK_TRACKER_FIRESTORE_KEY_FILE` | The absolute path of the service account key's JSON file, kept outside every repository. A path, not the key itself. |
| `BRICK_TRACKER_FIRESTORE_DATABASE` | The id of the Firestore database the app uses: the website's `VITE_FIREBASE_DATABASE_ID`, for example `ai-studio-1194a9a5-a224-4199-91a2-12532db60a46`. It is not a secret. |

The app's data lives in a named database, not `(default)`. Without
`BRICK_TRACKER_FIRESTORE_DATABASE` a service reads `(default)`, which is empty,
and the service log warns and names the variable. An id that is not a
database id is refused and nothing is backed up or refreshed. A project and a
database named by the shared lease's entry for the app win over the variables
(the key file variable's key still signs in). With neither route, the price
refresh says Firestore is not set up and names both: set the two variables, or
`desktop-kit-service lease app add lego-tracker <key.json> [--database <id>]`.
After setting either variable, restart the service host (last paragraph below):
a service reads the variables from the host's own environment, which is fixed
when the host starts, so switching one service off and on does not give it a
new value.

`prices.mjs` and `backup.mjs` load their TypeScript through `tsx` when the
service starts, so there is no build after a change to `service/`, but the
running service must be restarted. `desktop-kit-service reload` does not do it:
a reload restarts no running service (one whose module path is unchanged keeps
running its old code). Switching a service off and on does: each `services`
change reloads the host, `off` stops the service and `on` starts it again with
a fresh import of the changed files. From `C:\git_personal\desktop-kit`, run
these, then refresh in the app:

```powershell
node bin/desktop-kit-service.mjs services off lt-prices
node bin/desktop-kit-service.mjs services on lt-prices
node bin/desktop-kit-service.mjs services off lt-backup
node bin/desktop-kit-service.mjs services on lt-backup
```

After setting or changing one of the two variables, restart the host itself
from a new terminal (one opened after the variable was set), then run
`node bin/desktop-kit-service.mjs status` to check both services run:

```powershell
node bin/desktop-kit-service.mjs stop
node bin/desktop-kit-service.mjs start
```

## Deployment

Deployment targets **Vercel**, configured by `vercel.json`:
`api/index.ts` serves every `/api/*` route as a serverless function, and all
other paths fall back to `index.html` for the SPA.

1. Build Command: `npm run build`
2. Output Directory: `dist`
3. Supply the environment variables from `.env.example` (Firebase `VITE_*` keys and `GEMINI_API_KEY`).

Firebase configuration and rules deployment are managed in their own Firebase
store, outside this repo (there is no `firebase.json` here by design). The
`firestore.rules` in this repo is the readable source of record for what the
rules should say; when it changes, sync it to the Firebase store.
`firestore.indexes.json` is the same for the indexes: the one composite index
the app needs (`sets`: `userId` ascending, `createdAt` descending, for the
list's query in `src/data/firestoreBackend.ts`). Create it in the Firebase
console (Firestore, Indexes, Composite) or sync it with the rules.
The sets update rule also lets the owner repair an older set doc that lacks
`createdAt`, `setNumber`, `status`, `priority` or `name`: the update may only
add the missing fields and keep the rest. The `theme` field (a string of at most
60 characters) is one of the fields an update may change, so a copy of the rules
from before the theme filter must be synced again to store a theme. Likewise
the Deals percentages: a set's own `dealThreshold` (null, or a whole number 1 to
90) and `userSettings/{uid}.dealThreshold` (the global one) need the rules from
LT.DEALS synced, or saving a percentage is refused. A set's `setNumber` can be
changed after the set was added (LT.SET-EDIT, the card's Edit form), so it is in
the update rule's list of changeable fields too: a copy of the rules from before
that must be synced again, or an Edit save that changes the number is refused
(the card says so and names the field).

### Planned Sets API

```
GET /api/planned-sets/:token
```

No auth headers are needed: the random token in the URL is the credential, like
a registry link. Delete the link in the dialog to revoke it, then create a new
one. CORS is open (`Access-Control-Allow-Origin: *`) and responses are cached
for 60 seconds.

```json
{
  "title": "Planned sets",
  "updatedAt": "2026-10-21T09:30:00.000Z",
  "count": 1,
  "sets": [
    {
      "id": "abc123",
      "setNumber": "10305",
      "name": "Lion Knights' Castle",
      "priority": "high",
      "quantity": 1,
      "legoPriceHuf": 149990,
      "legoUrl": "https://www.lego.com/...",
      "productImage": "https://...",
      "releaseDate": null,
      "prices": [
        { "sourceId": "arukereso", "sourceName": "Arukereso", "price": 129990, "currency": "HUF", "priceHuf": 129990, "url": null }
      ]
    }
  ]
}
```

`prices` is sorted cheapest first. `price` is in the source's own `currency`,
and `priceHuf` is the comparable figure. Errors: `404` for an unknown token,
`502` if Firestore refuses the read (usually the `plannedLists` rule has not
been synced), and `503` if the server has no `VITE_FIREBASE_PROJECT_ID`.

The data is a snapshot written by the owner's browser, because the server has
no Firestore credentials. It is current as of the last time the app was open
after a change. `updatedAt` tells a consumer how fresh it is.

### Architecture
* **Frontend**: React 19, Vite 6, Tailwind CSS v4, Recharts for the price-history chart, motion/react for transitions.
  * Tailwind v4 is configured **CSS-first** in `src/index.css` via `@import "tailwindcss"` and an `@theme` block. There is deliberately no `tailwind.config.js`.
* **Backend**: Express. All routes live in `lib/server-api.ts` and are registered by both entry points (`server.ts` for local dev, `api/index.ts` for Vercel) so the two cannot drift apart.
* **Database**: Firebase Firestore with Google Authentication. There is no Admin SDK; **all** data authorisation is enforced by `firestore.rules`.

### Security notes
* `GEMINI_API_KEY` is server-side only and is never exposed to the client bundle.
* The API layer is unauthenticated by design (single-user app), so it relies on a per-IP rate limiter in `lib/server-api.ts`. On Vercel that limiter is per-instance and therefore best-effort: keep a hard spend cap on the Google Cloud side.
* Price-source URLs are user-configurable and fetched server-side, so they pass through `assertSafeOutboundUrl`, which blocks non-HTTP schemes and hosts that resolve into private ranges.
