# LEGO Tracker and the free Firestore quota

Work item LT.FIRESTORE-QUOTA.CHECK, 22 Dec 2026. Investigation only: no app code was changed. Based on origin/main at 3c97f51. Revised the same day under LT.FIRESTORE-QUOTA.CHECK.FIX1 after a review: desktop-kit's shared lease renewal was missing, so it is now row 14 in section 4, in every total, and FIX-10 in section 8. FIX-1 to FIX-9 and their answer text are unchanged.

This is the Markdown copy of `docs/reports/firestore-quota.html`. Make your picks on the HTML page (each fix has a pick and a comment box, and the page produces one answer text with every comment labelled by its question).

## 1. The short answer

The code alone should **not** use up 50,000 reads a day in steady state. By reading it I get about **9,900 reads a day when nobody opens the app**, about **12,800 on a normal day** and about **28,900 on a heavy day** (several always-open windows, many history charts). Writes stay around **2,300 to 3,000 a day** against 20,000, deletes are a handful, storage is a few tens of MB against 1 GiB, and outbound traffic is about 1-2 GB a month against 10 GiB. Reads are the only limit in play. These figures include desktop-kit's lease renewal (row 14 in section 4: +2,880 reads and +1,440 writes a day, assuming the lease holder plus one other PC); without it they are 7,000, 9,900 and 26,000 reads and 900 to 1,600 writes.

The largest steady cost is a poll that never stops: the price service (lt-prices) asks Firestore every 15 seconds whether the website wants a refresh. That is **5,760 reads a day, 11.5% of the free reads, doing nothing**, on the one PC that holds the lease (`service/worker.ts:27,80,105`).

The second largest is the lease itself: desktop-kit's shared Firestore lease looks at its document every 60 seconds on every PC where lt-prices is on, and the holder writes it back each time (`desktop-kit src/service/lease-firestore.ts:22,337,353,402-405`). That is **1,440 reads a day on each PC that looks and 1,440 writes a day on the holder**: **2,880 reads (5.8% of the free reads)** with the holder plus one other PC, and the **largest source of writes** (1,440 of the 2,305 on a quiet day, about 62%). The first version of this report left it out.

To actually hit 50,000 something must add a spike on top. By the code the likely candidates are: (a) the nightly backup (lt-backup), whose first or rebuilt copy can read up to 10,000 history rows per PC per day and which **retries every 30 minutes until it succeeds**; (b) many always-open windows plus history charts on histories that grow by one row a day; (c) another app in the same Firebase project (the quota is per project, not per app). **I cannot tell which from code alone.** Section 9 says what I need from you: a screenshot of the Firebase console Usage tab.

When the quota is out nothing is deleted and, by the SDK design, no edit is lost (inferred, untested). What happens to the 04:00 price run depends on when the quota runs out, and 04:00 in central Europe is about 19 hours into the quota day (it resets at midnight Pacific time, which is 09:00 local), the time it is most likely to be out. **If it runs out during the run, the rest of that day's prices is missed with no retry** (the host marks the day done before it runs the job). **If it is already out at 04:00**, the lease renewal is refused too, lt-prices stops itself about 3 minutes after the last renewal that worked (fail closed), and the day is not marked, so the run happens at the first check after the 09:00 reset instead of at 04:00 **[code]**. The website then shows a red banner whose text still says "this PC" (desktop-era wording).

I propose **10 fixes** (section 8), each with its saving and its risk. With the lease counted, the three cheapest (FIX-1 option A, FIX-2, FIX-3) take a quiet day from about 9,900 reads to about 6,300, and a normal day from about 12,800 to about 8,700. Adding FIX-7 (chart cache) brings a normal day to about 7,300. FIX-10 (slow the lease renewal) takes about 2,300 reads and 1,150 writes more off every day, so all of them together bring a quiet day to about 4,000 and a normal day to about 5,000. Each is queued as a work item that waits for your pick on this page.

## 2. What I did, and what I did not

- Read the code of every Firestore read, write, delete, listener, poll and timer I could find: the page (`src/`), the shared libraries (`lib/`), the local services (`service/`, on desktop-kit), the Vercel routes, `firestore.rules`, and desktop-kit's service host (the 04:00 scheduler, the backup service). The Electron desktop app is gone (CHROME.RETIRE), so its listeners and loops are not counted; code that still reads its bridge is dead.
- Changed **no app code**. Read **no** credential or key store, ran nothing against Firebase, and have **no live usage figures**: every number below is an estimate from the code with the assumptions in section 3.
- Labels: **[code]** means I read it in the code; **[inferred]** means it follows from how the Firestore SDK or billing works and I did not test it; **[verify]** means check it in the console.
- Not examined: `src/hooks/usePriceSources.ts`, `api/index.ts`, `src/hooks/useSession.ts`, `src/data/firestoreSync.ts` and `useDesktopSync.ts` (assumed dead, not confirmed), `src/lib/offlineCopy.ts`, `firestore.indexes.json`, `service/backup.mjs`, and whether lt-backup's status endpoint needs a host token. (`service/prices.mjs` was read afterwards, for the lease only.)
- **The lease (added under LT.FIRESTORE-QUOTA.CHECK.FIX1).** Read desktop-kit's `src/service/lease-firestore.ts`, `host.ts`, `define.ts`, `firestore-rest.ts`, `profile.ts` and `cli.ts` (HEAD 50cae6c), its setup (`bin/setup/plan.mjs`, `manifest.mjs`), and this repository's `desktop-kit.app.json`, `service/prices.mjs` and `service/pricesService.ts`. **Confirmed from code [code]:** the lease document `leases/lego-tracker` is kept in lego-tracker's own Firebase project and database, not in a database of the kit's own. The manifest's `lease` block names the project and `database: "{database}"`, the same `database` answer that fills `BRICK_TRACKER_FIRESTORE_DATABASE`, and the setup runs `lease app add lego-tracker ... --project ... --database ...` with it (`plan.mjs:143-147`, stored by `setLeaseApp`, `profile.ts:325-335`). `service/prices.mjs` is declared `leased` (manifest `"leased": true`), so a PC where it is on looks at the lease. **Could not confirm:** (a) each PC's own lease setting (`none`, `solo` or `firestore`, and whether its app entry names this database or none, which would mean `(default)`): it lives in the PC's desktop-kit profile, which holds key file paths, and I did not read it. Check it on each PC with `desktop-kit-service lease`; `none` and `solo` cost no Firestore at all. (b) Which PCs run lt-prices now, so how many look. (c) Whether the free quota counts this document the same way in a named database **[verify]**. (d) Live usage numbers (a console screenshot, section 9). (e) The 2 reads and 2 writes a day for the daily job's claim and finish on the holder are derived from code, not from a log; they are inside rounding and not added to the totals. (f) The lines for the lease are desktop-kit HEAD 50cae6c. lego-tracker vendors a build packed from f8c76b0, where `lease-firestore.ts` is unchanged (the numbers are the same) but `host.ts` and `define.ts` differ, so the lines I give for those two may be a little off in the vendored build.
- Platform modules: none matched this item (`aao modules match` found none above the threshold), so the session coded it and the gap is recorded here.

## 3. The limits, how they are billed, and my assumptions

| Free (Spark) limit | Per day / total | Where it matters here |
| --- | --- | --- |
| Document reads | 50,000 a day | The one in play. Reset at midnight Pacific time (09:00 central European time, summer and winter). |
| Document writes | 20,000 a day | About 2,300 to 3,000 a day with the lease renewal (900 to 1,600 without it). Far below. |
| Document deletes | 20,000 a day | A few (a cancelled refresh request, a removed set). |
| Stored data | 1 GiB | Price rows are about 25 MB a year at 70 sets. Far below. |
| Outbound data | 10 GiB a month | About 1-2 GB a month at the heavy-day rate. Below. |

**How reads are counted** (Firestore billing as I know it, **[verify]** against the console):

- A query or listener costs 1 read per document returned, and a query that returns nothing costs 1 read. A listener costs its whole result set when it starts, then 1 read for each document added or changed afterwards, **including changes written by the same client or by the service**. After a listener has been offline for more than about 30 minutes, it re-reads the whole result set.
- A security rule that calls `get()` or `exists()` is billed as a read. Here that is `isAllowedUser()` (`firestore.rules:19-24`, reads the allowlist document on every request that reaches an owner rule) and `ownsParentSet()` (`firestore.rules:173-176`, one `get` of the parent set on every price-history read query and create).
- The service account (REST) bypasses the rules, so the local services pay no rule reads, but they pay for every document they read.

**Timing:** the quota day ends at midnight Pacific time, which is **09:00 central European time**. The 04:00 price run and the 05:00 backup therefore run about 19 and 20 hours into the quota day, when the day's reads are most likely used up.

**Assumptions for every estimate:** N = 100 sets (P = 70 planned, 30 purchased; the range 60-150 scales the figures linearly), 2 devices or browser profiles in use (a laptop Chrome app and a phone), one PC holding the lt-prices lease, lt-backup running on 2 PCs, `BRICK_TRACKER_UID` not set (so the service looks the account up in Firestore), a device open about 4 hours a day, price history of about 150 rows per set (5 months), documents of 2-5 KB.

**The lease assumption (row 14):** one PC holds the lt-prices lease and **one other PC with lt-prices on looks at it**. The holder pays 1,440 reads and 1,440 writes a day (one look and one renewal a minute), the other PC 1,440 reads, so the lease adds **+2,880 reads and +1,440 writes a day** to what rows 1-13 give. With only one PC with lt-prices on it is +1,440 reads and +1,440 writes; each further such PC adds 1,440 reads. A PC whose lease setting is `none` or `solo` costs nothing. **[code]** for the loop and the numbers; **[verify]** which PCs run lt-prices and that the lease is in this database (section 2 says what I could not confirm).

## 4. The biggest users, with file and line

Reads a day at the assumptions above. "Per client" means one open website tab, installed Chrome app or phone app. Lines are from the commit this branch is based on; row 14's lines are desktop-kit's (HEAD 50cae6c). Row 14 comes last only to keep the other row numbers stable: it is the second-largest steady cost and the largest source of writes.

| # | Where | What it does | Reads a day | Writes a day |
| --- | --- | --- | --- | --- |
| 1 | `service/worker.ts:27,80,105` | lt-prices asks Firestore every 15 s for pending refresh requests (`where refreshRequests userId + status`). Runs 24 h on the lease PC, no backoff. An empty answer still costs 1 read. | **5,760** (11.5% of the limit; does not depend on N) | 0 |
| 2 | `service/worker.ts:61,63` | Each 2-minute heartbeat first looks the account up (`job.account()`, 1 read), then writes `desktopStatus/<uid>`. Not paid when `BRICK_TRACKER_UID` is set. | **720** | **720** |
| 3 | `service/refresh.ts:576`, `src/hooks/useRefreshService.ts:13,66` | Every idle `/status` call re-reads the account (`loadAccount`). The page asks every 60 s while a tab is visible. | 60 per visible hour per tab (1,440 for 24 h) | 0 |
| 4 | `src/hooks/useDesktopWorker.ts:274` (desktop-kit `watchDesktop`) | A live listener on `desktopStatus/<uid>` in every signed-in client. Each heartbeat write (row 2) is one read for every open client. | 30 per hour per client (720 for a client open 24 h) | 0 |
| 5 | `service/refresh.ts:213,484` | Every run (04:00 daily, Refresh now, each website request) reads **all** the account's sets (`where sets userId`, no limit), then filters in memory. | N + 4 = about 104 per run | Daily run: about 2P + 3 = 145 (a set update and a history row per priced set) |
| 6 | `service/backupService.ts:76-89`, desktop-kit `startServiceBackup` | 05:00 backup on each PC where lt-backup is on: 2 documents, the sets, and one history query per set (new rows only after the first copy). **Retries every 30 min until it succeeds.** | About 200-250 per PC when healthy. First or rebuilt copy: up to 10,000 + N per day per PC. A failed run: see section 6. | 0 (local files) |
| 7 | `src/data/firestoreBackend.ts:75-107` | The sets listener: N reads at each cold start (new profile, or more than about 30 min offline), then 1 per changed set. | 100 per cold start; a price run of P sets = 70 per open client | 0 |
| 8 | `src/data/firestoreBackend.ts:153-161`, `src/components/SetCard.tsx:269-285` | The price-history chart reads the **whole** subcollection every time it is opened (`orderBy date`, no limit, no cache). | H + 2 per open (H = rows for that set, about 150, +1 a day) | 0 |
| 9 | `firestore.rules:19-24,173-176` | Rule reads: the allowlist document on each request reaching an owner rule, plus the parent set on each price-history request. | +1 per request, +2 per history request **[verify]** | 0 |
| 10 | `src/App.tsx:809-833` | A refresh run from the page itself (only when no local service is used): 2 client writes per set. | About 3 rule reads per set | 2 per set (P = 70: 140) |
| 11 | `src/hooks/usePlannedList.ts:87,136-169` | The planned-list snapshot is written 3 s after a change, as 2 writes (list, purchases). The listener delivers it to other devices. | 1 per delivery | 2 per change burst per device |
| 12 | `lib/server-api.ts:2386-2411` | `GET /api/planned-sets/:token` reads `plannedLists/<token>` for each outside caller (BrickBudget). | 1 per call | 0 |
| 13 | `src/App.tsx:281-297`, `src/lib/dataSource.ts:69` | A 5-minute probe, only after the page has switched to the desktop's Drive copy. | 288 (only in that state) | 0 |
| 14 | desktop-kit `src/service/lease-firestore.ts:21-22,337,353,402-405` (lease document `leases/lego-tracker` in the app's own database, `desktop-kit.app.json` `lease.database`; `service/prices.mjs` is `leased`) | The shared lease. Every PC where lt-prices is on looks at the lease document every 60 s (`LEASE_RENEW_MS` = 60,000, `store.get` at :337; the next look is set at :402-405). The holder writes it back on each look to extend the hold by 3 minutes (`store.update` at :353, `LEASE_TTL_MS` = 180,000). A failed look or a PC asking for the lease retries every 20 s (`LEASE_RETRY_MS`). Plus the daily job's claim and finish on the holder (`lease-firestore.ts:471-501`, `host.ts:357-381`): 2 reads and 2 writes a day, not added to the totals. | **1,440 on each PC that looks** (2,880 for the holder plus one other PC; 5.8% of the limit; does not depend on N) | **1,440 on the holder only**, 0 on a standby |

**Per open window.** One window costs about 105 reads to start (100 sets, the planned list, the settings document, the status document, plus rule reads), about 30 reads an hour while open (row 4), 70 more each time a price run changes the planned sets while it is open, and H + 2 for each chart. A device open 4 hours with 3 cold starts costs about 300 + 120 = 420 reads plus its charts.

**Per PC.** The lease-holding PC pays rows 1, 2, 5, 14 (1,440 reads and 1,440 writes) and (while a page tab is visible) 3. Every other PC where lt-prices is on pays row 14's 1,440 reads. Every PC where lt-backup is on pays row 6. A PC with only lt-lookup pays nothing (it uses no Firestore), and neither does a PC whose lease setting is `none` or `solo`. A preferred PC (the mini PC) that asks for a lease a non-preferred PC still holds looks every 20 s until it gets it (up to 4,320 reads a day while that lasts, which is brief).

## 5. Scenario totals

| Scenario | What is in it | Reads | of 50,000 | Writes | of 20,000 |
| --- | --- | --- | --- | --- | --- |
| Quiet day | Nobody opens the app. Rows 1 + 2 + 14 + one daily run + 2 healthy backups: 5,760 + 720 + 2,880 + 104 + 2 x 230. Writes: 720 + 1,440 + 145. | **9,924** | 20% | 2,305 | 12% |
| Normal day | Quiet, plus 2 devices open about 4 h with 3 cold starts each (600), the status listener (240), one manual refresh (105 + 140 delivered), 10 chart opens at H = 150 (1,520) and one visible tab for 4 h (240). | **12,769** | 26% | 2,490 | 12% |
| Heavy day | Quiet, plus 4 always-open clients (listener 2,880, 6 cold starts each 2,400), 5 manual refreshes (525 + 1,400 delivered), the daily run delivered to 4 clients (280), 40 chart opens at H = 250 (10,080), one visible tab all day (1,440). | **28,929** | 58% | 3,040 | 15% |
| Bad day | Heavy, plus a first or rebuilt backup copy on 2 PCs (up to 10,000 + N each), or a backup that fails after reading and retries. | **49,100 and up** | 98% and up | 3,040 | 15% |

**The lease in these totals:** every row includes row 14 as +2,880 reads and +1,440 writes (the holder plus one other PC looking, section 3). Without it the same days are 7,044 / 9,889 / 26,049 / 46,000 and up reads and 865 / 1,050 / 1,600 / 1,600 writes. With one PC only it is +1,440 reads instead of +2,880.

**So:** steady state is 9,900-28,900, under the limit. With the lease counted a bad day comes to within about 2% of 50,000, so a day over 50,000 needs only a small spike on top (section 6, row "backup") or a source outside this repository. Writes cannot reach their limit in normal use (at most 15%).

## 6. When the quota runs out

The questions of this item: which errors are caught, what the user sees, whether data is lost or a write is silently dropped, and whether a retry loop makes it worse.

| Who | What happens | Lost data? | Label |
| --- | --- | --- | --- |
| lt-prices, the 04:00 daily run | `service/firestoreRest.ts` turns a 429 / RESOURCE_EXHAUSTED into a thrown `refused('write', ...)` (no retry, 30 s timeout). `service/refresh.ts:540-553` records the run as failed and rethrows. The desktop-kit host wrote "done today" **before** running the job and does not retry a failed one that day. **If the quota runs out during the run, the rest of the day's prices is missed:** a gap in the history of the sets not yet priced and a stale quote until the next run. **No retry loop.** (If the quota is already out when 04:00 comes, the run does not start and is not marked; see the next row.) | No data lost; the rest of one day of prices missed. | [code] |
| desktop-kit's lease (every PC with lt-prices on), including at 04:00 | The renewal throws on a 429 (`Firestore refused the write (...)`) and the look's catch calls `unreachable` (`lease-firestore.ts:394-396`), which retries every 20 s instead of every 60 s (a constant rate, not growing). The holder keeps its hold until its expiry minus the 15 s margin, about 2.75 minutes after its last renewal, and then **the host stops its leased services (lt-prices) on that PC**; a standby cannot read the lease either, so none takes over (fail closed). The website falls back to Gemini meanwhile. **The 04:00 daily:** the host's claim catches the error, returns "the lease could not tell" and does **not** mark the day (`host.ts:265-275,360-361`), and `dueDay` (`define.ts:159-165`) keeps the daily due for the rest of that local day. So a quota that is already out at 04:00 does not lose the run: after the 09:00 reset the lease is regained, lt-prices starts again and the daily runs at its first check, about 09:00 instead of 04:00. Only the in-run case in the row above misses the rest of the day. Whether a refused call is billed is **[verify]**; I assume not, so the 20 s retries cost nothing. | No. The 04:00 run is late, not lost, when the quota was out before it started. | [code] for the flow; [inferred] for the billing of refused calls. |
| lt-prices, the request worker | `service/worker.ts:96-98` warns once (deduplicated), but the 15 s poll and the 2-minute heartbeat keep firing against a quota that is out, with no backoff and no use of the quota state. It is wasteful, not harmful: a refused call does no work. | No. | [code] |
| lt-backup (05:00) | The only real retry loop. A failed run is tried again every 30 minutes from 05:00 until it succeeds or midnight (desktop-kit `BACKUP_RETRY_MS`, about 38 attempts a day). While the quota is out each attempt is refused early and costs little, and it heals itself after the 09:00 reset. **It becomes costly when a run fails after it has read a lot** (a late error, an unreadable body, a write failure on the PC): the rows read are thrown away and read again, up to the 10,000-read budget plus N per attempt, which can use the whole day's quota on its own. Both knobs (`retryMs`, `budget`) are options this app does not set (`service/backupService.ts:131-142`). | No (the older copies stay). | [code] for the loop, [inferred] for the cost; confirm with the service log ("the backup failed:") and the last run's `reads`. |
| Website, installed Chrome app, phone: the sets listener | `classifyFirebaseError` (`src/lib/dataHealth.ts:65-66`) maps resource-exhausted to `quota-exceeded`. In Auto the page switches to the desktop's Drive copy when a Drive session exists; otherwise it shows the red banner "Firebase's daily free quota is used up" with a "Use my desktop's copy" button. `useSets` falls back to the cached sets (`localStorage cachedSets`) and shows a generic error text, because `handleFirestoreError` (`src/lib/dataErrors.ts`) does not name resource-exhausted. The SDK ends a listener that errors, so the page recovers by the 5-minute probe (only after a switch) or a reload. | No. Shows the last cached sets. | [code] for the page; [inferred] for the SDK ending the listener. |
| Edits made while the quota is out | The SDK keeps unsent writes in its offline queue (IndexedDB on the website and phone) and retries with backoff, so they are not dropped. But an `await updateDoc(...)` does not finish until the server accepts it, so a batch refresh run from the page (`App.tsx:809-833`, `Promise.allSettled`) can stay "busy" until the reset or until the tab is closed, with no message that explains why. | Not lost. May hang. | [inferred] |
| Sign-in | `hasAccess` (`src/data/firebaseSession.ts:70-77`) counts any error except permission-denied as allowed, so a quota error does not sign anyone out. Sign-out keeps the offline copy when edits are unsent. | No. | [code] |
| Outside callers (BrickBudget) | `GET /api/planned-sets/:token` (`lib/server-api.ts:2386-2430`) turns any non-200 from Firestore, including 429, into a 502 "Could not read the planned list". BrickBudget cannot book purchases from the list while the quota is out. | No. | [code] |
| Dead code | The page's 04:00 scheduler (`App.tsx` about 960-1034), `firestoreChannel` and `dailyRunAction` (30-minute retry) are gated on `isDesktopApp`, which is always false now, so they cannot make anything worse. | - | [code] |

**Does a retry loop make it worse?** The daily run does not retry. The request worker polls at a constant rate whatever the quota says (row 1, wasteful but not growing), and the lease looks every 20 s while it cannot reach Firestore (row 14, also a constant rate). **Only lt-backup has a real loop**, and it is bounded only by the 30-minute interval, so a failing-after-reading backup is the one thing in the code that can multiply cost.

**Note for FIX-8:** its "run the missed 04:00 daily once after the reset" is still right for the case where the quota runs out during the run (the day is already marked). When the quota is out before 04:00 the host already runs the daily after the reset on its own (lease row above), so FIX-8 must not add a second run for that case: check the day's `refreshRequests/daily-<uid>-<day>` claim before running.

## 7. How much the fixes save together

| Day | Today | After FIX-1 A + FIX-2 + FIX-3 | After FIX-1 B + FIX-2 + FIX-3 | Also with FIX-7 |
| --- | --- | --- | --- | --- |
| Quiet | 9,924 | about 6,300 | about 4,900 | same |
| Normal | 12,769 | about 8,700 | about 7,300 | about 7,300 (A) / 5,900 (B) |
| Heavy | 28,929 | about 21,000 | about 19,600 | about 12,000 (A) / 10,600 (B) |

These include the lease (+2,880 reads a day, section 3), which FIX-1, FIX-2, FIX-3 and FIX-7 do not touch: each figure is the earlier one plus 2,880. FIX-10 changes that part, so it is in a second table:

| Day | FIX-10 alone | FIX-1 A + FIX-2 + FIX-3 + FIX-10 | FIX-1 B + FIX-2 + FIX-3 + FIX-10 | Also with FIX-7 |
| --- | --- | --- | --- | --- |
| Quiet | 7,620 | about 4,000 | about 2,600 | same |
| Normal | 10,465 | about 6,400 | about 5,000 | about 5,000 (A) / 3,600 (B) |
| Heavy | 26,625 | about 18,700 | about 17,300 | about 9,700 (A) / 8,300 (B) |

FIX-10 renews the lease every 5 minutes instead of every minute, so the lease costs 288 reads a day per PC that looks and 288 writes on the holder: with the holder plus one other PC that is 576 reads instead of 2,880 (saving **2,304 reads a day**) and 288 writes instead of 1,440 (saving **1,152 writes a day**; a quiet day's writes fall from 2,305 to about 1,150). With only one PC the saving is about 1,150 reads and 1,150 writes. Today's figures are in the first table; these are all **[inferred]** from the code and the assumptions in section 3.

FIX-4 (backup guard) saves nothing on a healthy day. It caps the one case that can cost tens of thousands, so it is insurance, not a saving. The savings of FIX-5 and FIX-6 are small per day and are listed in the cards.

## 8. Fix proposals, and your pick

Pick one option per fix and add a comment if you want (every comment is optional). Each fix is queued as a work item `LT.FIRESTORE-QUOTA.FIX-<n>` that **waits for your pick on this page** (it needs a decision). "Chrome app" says whether the fix reaches the installed Chrome app (the website installed from Chrome, plus its local services), as your rule requires the Chrome app to act like the old desktop app. The suggested order is FIX-2, FIX-1, FIX-10, FIX-4, FIX-3, FIX-8, FIX-7, FIX-5, FIX-6, FIX-9. FIX-10 was added after a review (LT.FIRESTORE-QUOTA.CHECK.FIX1); FIX-1 to FIX-9 and their answer text are unchanged.

### FIX-1: Slow the lt-prices request poll

_Cheap and safe: do option A at least._

- **What:** The price service polls Firestore for pending refresh requests every 15 s all day (`POLL_MS` in `service/worker.ts:27`; the query at line 80, the timer at line 105). **A:** poll every 30 s (still under the website's 45 s claim timeout, so no kit change). **B:** poll every 60 s and raise the claim timeout in desktop-kit's jobs (`claimTimeoutMs`, 45 s) to 90 s, which needs a desktop-kit release and a new vendored tgz. **C:** A, plus a 5-minute poll between 00:00 and 07:00 local, when nobody asks.
- **Saves:** A: **2,880 reads a day**. B: **4,320**. C: A plus about **750**. The saving does not depend on N and is paid every day on the lease PC.
- **Risk:** Low. A hand-off waits up to 30 s (A) or 60 s (B) to be noticed. A request not claimed within the website's 45 s window falls back to Gemini, as it already does when the service is busy. Under C a request at night may wait up to 5 minutes and fall back.
- **Chrome app:** Yes: this is the Chrome app's own local service (lt-prices), which serves the website, the installed Chrome app and the phone alike. No page change.
- **Options:** A: poll every 30 s; B: poll every 60 s and raise the kit claim timeout to 90 s; C: A, and 5 minutes between 00:00 and 07:00; Later; Skip
- **Work item:** `LT.FIRESTORE-QUOTA.FIX-1` (waits for your pick)

### FIX-2: Remember the account in the lt-prices service

_Cheap, low risk. Do it._

- **What:** Each heartbeat (`service/worker.ts:61`) and each idle `/status` call (`service/refresh.ts:194,576`, `loadAccount`) reads `localService/lego-tracker` to find the account. Keep the account in memory for 30 minutes, refresh it when the website names an account (POST `/account`, `setAccount`) and when it is missing. **No-code alternative today:** set the non-secret environment variable `BRICK_TRACKER_UID` on the lease PC; the service already prefers it and then makes no such read.
- **Saves:** **720 reads a day** (the heartbeat) plus **60 per visible tab-hour** (up to 1,440 for a tab visible 24 h). Nothing else changes.
- **Risk:** Low. The uid can be up to 30 minutes stale after the user switches account, unless `setAccount` clears it (it must).
- **Chrome app:** Yes: the Chrome app's own local service (lt-prices). No page change.
- **Options:** Do it in code; I will set BRICK_TRACKER_UID myself (no code); Later; Skip
- **Work item:** `LT.FIRESTORE-QUOTA.FIX-2` (waits for your pick)

### FIX-3: Replace the live desktopStatus listener with a read on demand

_Do it after FIX-1 and FIX-2._

- **What:** `src/hooks/useDesktopWorker.ts:267-278` opens `watchDesktop(uid, ...)`, a live listener on `desktopStatus/<uid>`, in every signed-in client. The service writes that document every 2 minutes, so each open client reads it 30 times an hour. Replace the listener by a single `getDoc` when the tab becomes visible, right before a hand-off (`delegate`, so the answer is exact when it matters), and at most every 5 minutes while visible. **Alternative or addition (kit-owned):** a 4-minute heartbeat and a 10-minute online window halve both the writes and the fan-out.
- **Saves:** Up to **720 reads a day per window open 24 h** (30 an hour; a 4-hour window saves 120). With 4 always-open windows, 2,880 a day.
- **Risk:** Low to medium. The "PC online" indication can lag up to 5 minutes unless it is read at the click; the exact read before a hand-off keeps delegating correct. A missed "online" falls back to Gemini as today.
- **Chrome app:** Yes: shared page code, so the website, the installed Chrome app and the phone change together.
- **Options:** Do it (on-demand read); Do it and also ask for the slower kit heartbeat; Later; Skip
- **Work item:** `LT.FIRESTORE-QUOTA.FIX-3` (waits for your pick)

### FIX-4: Cap the lt-backup retry rate and read budget

_Insurance against the one loop that can multiply cost. Do it._

- **What:** desktop-kit's `startServiceBackup` retries a failed backup every 30 minutes until it succeeds (`retryMs` default 30 min, about 38 attempts a day from 05:00) and reads up to 10,000 history rows plus N per run (`budget`). `service/backupService.ts:131-142` sets neither. Set `retryMs` to 3 hours (at most 7 attempts a day) and `budget` to 3,000, so a first or rebuilt copy fills over several days instead of one. **Optional kit change:** stop after 3 failed attempts a day, and after a quota error wait until 09:05 central time.
- **Saves:** **Nothing on a healthy day (about 230 reads either way).** The point: a backup that fails after reading can use the whole 50,000 on its own (38 attempts x up to 10,100 reads); with this fix the worst case per PC is about 21,700 (7 x 3,100), and about 9,300 with the 3-attempt kit change. A first copy no longer reads 10,000+ in one day.
- **Risk:** Low. The first full backup takes several days longer, and a failing backup is retried less often. The older copies stay either way.
- **Chrome app:** Yes: the Chrome app's own local service (lt-backup, one per PC). Nothing on the website or phone.
- **Options:** Do it: retry every 3 h, budget 3,000; Do it and ask for the kit change (3 attempts a day, wait after a quota error); Later; Skip
- **Work item:** `LT.FIRESTORE-QUOTA.FIX-4` (waits for your pick)

### FIX-5: Service requests read only the named sets

_Small saving, low risk._

- **What:** `loadAccountData` (`service/refresh.ts:213`) reads every set of the account, and the run filters to the requested ids in memory (line 484). For a website request or a single card refresh that names k sets, read just those k with one `get` each and check that each belongs to the account (`userId`), because the service account is not held to the rules. The daily run and Refresh now still read all sets.
- **Saves:** About **N - k reads per request** (95 at N = 100 with one set named). Ten card refreshes a day: about 950 reads.
- **Risk:** Low. The `userId` check must stay (the service account bypasses the rules). A named id that is not found must be skipped, not fail the run.
- **Chrome app:** Yes: the Chrome app's own local service (lt-prices). No page change.
- **Options:** Do it; Later; Skip
- **Work item:** `LT.FIRESTORE-QUOTA.FIX-5` (waits for your pick)

### FIX-6: Do not rewrite a set document when nothing changed

_Medium risk, medium saving: decide after the console numbers._

- **What:** A priced set gets two writes every run: its `sets/{id}` document (with the server time) and a `priceHistory` row (`service/refresh.ts` priceSets, `priceRefreshWrites` in `src/lib/priceRefresh.ts`, shared with the page's own run at `App.tsx:809-833`). Write the set document only when something it shows changed (price, stock, title, image) and keep the history row every run (it carries the "checked at" time). Today every open client also reads each changed set document, and the planned list is rewritten after it.
- **Saves:** Up to **P = 70 writes** a run, **70 reads per open client** per run, **70 rule reads** if the page does the run, and 2 planned-list writes per open client. About 140-300 operations a day on a quiet day, up to 1,000+ on a heavy day.
- **Risk:** Medium. Check what reads the set's own "last checked" or `updatedAt` field in the UI before dropping the write (move it to the history row if so), and the `lastSynced` signature of the planned list.
- **Chrome app:** Yes: `priceRefreshWrites` is shared by the service (Chrome app) and the page (website, installed Chrome app, phone).
- **Options:** Do it; Later; Skip
- **Work item:** `LT.FIRESTORE-QUOTA.FIX-6` (waits for your pick)

### FIX-7: Cache the price-history chart and read only new rows

_The best page-side saving; grows in value every day._

- **What:** `getPriceHistory` (`src/data/firestoreBackend.ts:153-161`) reads the whole history subcollection every time a chart is opened (`SetCard.tsx:269-285`), so a set with 150 rows costs 150 reads (plus 2 rule reads) per open, and the cost grows by 1 a day. Keep the rows per set in IndexedDB (or at least in memory for the session), and on open read only the rows newer than the newest cached one. Rows are create-only, so appending is sound. Optionally show the last 365 days first with a "load more".
- **Saves:** **150 to 365+ reads per chart open.** Ten opens a day: 1,500 to 3,650 reads a day. Larger every day.
- **Risk:** Low to medium. The cache must be keyed by account and cleared on sign-out (as `cachedSets` is), and the query needs an index on the ordering field (check `firestore.indexes.json`).
- **Chrome app:** Yes: shared page code, so the website, the installed Chrome app and the phone change together.
- **Options:** Do it (cache + new rows only); Do it, and show the last 365 days with "load more"; Later; Skip
- **Work item:** `LT.FIRESTORE-QUOTA.FIX-7` (waits for your pick)

### FIX-8: Behave well when the quota runs out: back off, retry the missed day, say it plainly

_No saving, but it turns a silent miss into a clear state._

- **What:** **Service (lt-prices):** on a 429 / RESOURCE_EXHAUSTED from `service/firestoreRest.ts`, remember "quota out until the next midnight Pacific time" (09:00 central European time), skip the poll and the heartbeat until then, show it in `/status`, and run the missed 04:00 daily **once** after the reset (the host marks the day done before running and never retries, so this needs its own `ctx.every` check). **Page:** map `resource-exhausted` in `handleFirestoreError` (`src/lib/dataErrors.ts`) to a clear sentence; reword the `quota-exceeded` steps in `src/lib/dataHealth.ts:151-157` (drop "this PC": say changes made here are kept in this browser and sent after the reset, about 09:00 central European time); show a notice when a page-side refresh stays pending; let the listener recover after the reset.
- **Saves:** No direct read saving (a refused call does no work). It stops a missed day of prices from staying missed and replaces the generic "Something went wrong" and the stuck "busy" refresh with a clear message.
- **Risk:** Low. The timezone maths (midnight in America/Los_Angeles) must be done with `Intl`, not a fixed offset.
- **Chrome app:** Yes: both the Chrome app's local services (lt-prices, lt-backup) and the shared page code (website, installed Chrome app, phone).
- **Options:** Do it (service and page); Service part only; Page part only; Later; Skip
- **Work item:** `LT.FIRESTORE-QUOTA.FIX-8` (waits for your pick)

### FIX-9: Remove the dead desktop code that could wake up

_Low priority housekeeping; no saving._

- **What:** After CHROME.RETIRE the Electron bridge is dead (`isDesktopApp` is always false), but code that reads it is still there: the page's 04:00 scheduler (`App.tsx` about 960-1034), `firestoreChannel`, `scheduleDailyRun` / `dailyRunAction` (a 30-minute retry), and likely `src/data/firestoreSync.ts` and `useDesktopSync`. Confirm each is unreachable, then remove it, with its specs.
- **Saves:** Nothing today. It removes code that would start a retry loop and local-copy sync if the flag were ever true by accident.
- **Risk:** Low, but it touches `App.tsx` widely (merge conflicts with other fixes). Do it last.
- **Chrome app:** Does not change the Chrome app's behaviour: it removes only paths that cannot run there.
- **Options:** Do it; Later; Skip
- **Work item:** `LT.FIRESTORE-QUOTA.FIX-9` (waits for your pick)

### FIX-10: Slow the desktop-kit lease renewal

_Cheap and owned by the kit: do it after FIX-2 and FIX-1._

- **What:** desktop-kit's shared Firestore lease looks at its document every 60 s on every PC where lt-prices is on, and the holder writes it back each time (row 14). In `desktop-kit src/service/lease-firestore.ts:21-22` change `LEASE_RENEW_MS` from 60 s to **5 min** and `LEASE_TTL_MS` from 3 min to **15 min**; `LEASE_MARGIN_MS` (15 s) and `LEASE_RETRY_MS` (20 s) stay. It needs a desktop-kit release and a new vendored `vendor/desktop-kit-0.1.0.tgz` here (the vendored build was packed from f8c76b0, where this file is the same as at HEAD). If the host allows per-app values, passing `ttlMs` and `renewMs` (`FirestoreLeaseOptions`, `lease-firestore.ts:36-43`, `createFirestoreLease` at :545) would do it without changing the kit's defaults for other apps.
- **Saves:** About **1,150 reads and 1,150 writes a day on the holder** and about **1,150 reads a day on each other PC that looks** (the lease falls from 1,440 to 288 a day per PC): about 2,300 reads and 1,150 writes with the holder plus one other PC, as in the second table of section 7. The smaller option (renew every 3 min, hold 9 min) saves about 960 of each. It does not depend on N and is paid every day. It also takes the lease from the second-largest read cost to a small one, and a quiet day's writes from about 2,300 to about 1,150.
- **Risk:** Low to medium. **A dead holder is replaced up to 15 minutes later instead of 3**. The 04:00 daily is not lost by that: `dueDay` (`define.ts:159-165`) keeps a daily due for the whole local day after 04:00 and the host marks the day only when it has claimed it, so a late takeover only delays the run, by up to about 15 minutes **[code]**; the specs must still show that the daily is taken in time when the holder dies just before 04:00. A hand-back to the preferred PC (the mini PC) waits up to 5 minutes instead of 1 (`askedLately` uses `renewMs`), and a stale ask is honoured for 15 minutes instead of 3 (`askOf` uses `ttl`) **[code]**; `HAND_BACK_TIMEOUT_MS` (60 s) is unchanged. When the quota is out, lt-prices stops itself after up to about 14.75 minutes instead of 2.75 (fail closed, section 6). The kit's own specs and a release are needed, and each PC picks it up only when its vendored build is replaced.
- **Chrome app:** Yes: the lease is the Chrome app's own local-service layer (lt-prices runs on it). No page change.
- **Options:** Do it: renew every 5 min, hold 15 min; Do it, smaller change: renew every 3 min, hold 9 min; Later; Skip
- **Work item:** `LT.FIRESTORE-QUOTA.FIX-10` (waits for your pick)

## 9. What I need from you

- **A screenshot of the Firebase console usage tab** (Firestore, the database the app uses, "Usage": reads, writes and deletes a day for the last 7 to 30 days). It settles whether the app, the backup or something else is the spike, and whether FIX-4 is urgent. I did not read any key or credential for this and will not.
- If you can see it, the **lt-backup last run** on each PC where it runs (its status text or log: "the backup failed:", the run's reads and note). A first copy or a failing run shows up there.
- On each PC where lt-prices may run, the output of `desktop-kit-service lease` (the lease setting: none, solo or firestore) and which of them run lt-prices. It settles how many PCs look at the lease (row 14) and whether the lease document is in this app's database.
- Whether **another app uses the same Firebase project** (the quota is per project; BrickBudget has its own, read in `src/lib/brickBudgetCloud.ts`).
- If a day in the console is far above 10,000: that date, and whether a new PC, a new browser profile or a backup rebuild happened then.

## 10. Not worth a fix, and what is left

- Merging the planned list's two writes into one (`usePlannedList.ts:136-169`): 1-2 writes a burst, negligible against 20,000.
- The allowlist rule read (`firestore.rules:19-24`): it costs 1 read per request, but removing it needs custom claims or an Admin SDK, and this app has neither by design. Accepted.
- Everything under "not examined" in section 2.
- The numbers are estimates. The console screenshot turns them into facts and may reorder the picks above.

## 11. Measured since: when the quota actually ran out, and what spent it (LT.REFRESH-STRIP.429, 24 Dec 2026)

This section is in the Markdown copy only; `firestore-quota.html` is the 22 Dec report and is not changed.

**The measurement.** The lt-prices service log (desktop-kit's `service/logs`, times in UTC) shows the day's quota going out at these times. The quota resets at 08:00 UTC (midnight in Los Angeles), so the hours are counted from there, and an hourly rate is 50,000 reads over those hours.

| Day (UTC) | Quota out at about | Hours after the 08:00 reset | Reads an hour if all 50,000 went in that time |
| --- | --- | --- | --- |
| 19 Dec | 17:20 | 9.3 | about 5,400 |
| 20 Dec | 17:20 | 9.3 | about 5,400 |
| 21 Dec | 18:20 | 10.3 | about 4,800 |
| 22 Dec | 16:32 | 8.5 | about 5,900 |
| 23 Dec | 21:35 | 13.6 | about 3,700 |

So the project spent **3,700 to 5,900 reads an hour, steadily**, from the reset until it ran out. The model in sections 1 and 5 says about **410 an hour** on a quiet day (9,900 a day) and about 1,200 an hour on a heavy day (28,900). The measured rate is 3 to 14 times the model, so something not in the model spent most of the quota. **Caveat:** the quota is the project's (`gen-lang-client-0093247413`), not this service's; the log shows when it ran out, not who spent it. Only lego-tracker's `desktop-kit.app.json` names that project among the repositories in `C:/git_personal`, so another consumer is unproven, not ruled out.

**The most likely multiplier (reasoned, not proven): stale pending refresh requests, re-read by every poll.** The request worker asks Firestore for the account's `refreshRequests` with `status == pending` on each poll, and a query is billed per document it returns. A request the website made and nobody claimed or cancelled stayed `pending` for ever: the service only claimed fresh ones, and the page cancels an unclaimed request itself only while that page is open and the write is accepted (it is not, while the quota is out). Each stale document was then read again by every poll. With the old 15 s poll (240 polls an hour, the code the running service still had) that is K x 240 reads an hour, and 3,700 to 5,900 an hour means **K of about 15 to 25 stale pending documents**, a count that website hand-offs from several days could well reach. It also feeds itself: when the quota is out the page's cancel is refused, so the pile does not shrink. K is not known (the Firebase console, or the meter below, would show it).

**What changed (this item):**

- **`service/worker.ts` `closeStale`.** A pending request that is too old to claim (`shouldClaim` false) is ended as `cancelled` with a version precondition (so a request another side just claimed is left alone), at most 50 a poll (`CLOSE_AT_MOST`), and the day's `daily-<uid>-<day>` requests are left to `service/refresh.ts` (`DAILY_PREFIX`). After the first poll K is 0, so a poll costs 1 read: at the 60 s poll that is **1,440 reads a day instead of K x 1,440** (28,800 at K = 20). Nothing is closed while the quota is out (the poll does not run), and each close is one write, once per document.
- **`service/readMeter.ts`.** The service counts its own reads by collection (`onRead` in `service/firestoreRest.ts`: a get is 1, found or not; a query is one per document, or 1 when empty; a refused call is not counted), per quota period (it starts again at each 08:00 UTC reset), puts the tally in `/status` as `reads` and writes it to the log when the quota runs out (a line of the form "this service has read <total> documents since <time> (<collection> <n>, ..., other <n>)", the four biggest collections named). It is a count of what this service asked for, not Firestore's bill: the website, other PCs and other apps in the project are not in it. The next time the quota runs out the log answers whether this service was the spender, and which collection.

**The strip.** The same quota explains the failure that started this item. The refresh strip's Refresh now asked the service to run, and the service's run **reads the whole account** over REST (`where sets userId`, N documents, plus the account and `userSettings`) and is refused with 429 when the free reads are out. Update All reads nothing new (the sets are loaded in the page) and writes through the SDK, which keeps the writes and sends them when Firestore accepts them. The strip now runs Update All's own path (`handleBatchRefresh` over the planned sets, prices only), so it costs no read of its own and fails where Update All does not; the service's Refresh now remains only for a page with no planned sets.

**The missed 04:00 run (the retry).** `service/refresh.ts` already keeps a daily run the quota stops as `missedDaily` (FIX-8; the day is known from the start of the run, so even a 429 on its first read is recorded) and `lt-prices` makes it up once after the 08:00 UTC reset, while that refresh day is still today (`catchUpDaily`, a 60 s timer that reads nothing from Firestore while it waits). `service/refreshQuota.test.ts` covers it, including the quota being out at the start. The 24 Dec run was not recovered because the service then running was module code from before FIX-8 (it kept no `missedDaily`), and a manual run later overwrote `lastRun`; after the reset, Refresh now on the page does the day.

**Which build is live.** `GET /api/version` and the footer marker (Version row in Storage settings) show the commit a deployment was built from (`lib/buildInfo.ts`, set by Vercel's `VERCEL_GIT_COMMIT_SHA`). Before this item nothing showed it; GitHub's deployments API listed the Production deployment of `9d2c91f` as `success` at 2026-12-23T11:01:55Z, read from the API, not from the live site.
