// LT.THEME.PHONE-MISSING: a page that stays open (or an installed app resumed from the phone's recent
// apps) keeps the bundle it started with for ever: the service worker takes a new deploy over at once,
// but only a reload loads it, and the worker's hourly update check is a timer a phone that sleeps
// does not run. So the page asks the server which commit it was deployed from (GET /api/version) when
// it opens and each time it becomes visible again, and offers a Reload when that is not its own.
// Pure parts here (the throttle and the verdict); the hook is src/hooks/useStaleBuild.ts.

import { compareBuilds } from '../../lib/buildInfo';

/** The server is asked at most this often by one page, so flipping between apps costs nothing. */
export const STALE_CHECK_GAP_MS = 5 * 60 * 1000;

/** Whether the server is to be asked now: never asked yet, or the last ask is old enough. */
export function staleCheckDue(
  lastAt: number | null,
  now: number,
  gap: number = STALE_CHECK_GAP_MS
): boolean {
  // A time in the future (a clock set back) counts as due rather than blocking for ever.
  return lastAt === null || lastAt > now || now - lastAt >= gap;
}

/**
 * Whether this page is an older build than the server's. A dev build, or a server that does not
 * know its commit or did not answer, is never "stale": nothing is offered on a guess.
 */
export function isStaleBuild(pageCommit: string, serverCommit: string | null): boolean {
  return compareBuilds(pageCommit, serverCommit) === 'differs';
}
