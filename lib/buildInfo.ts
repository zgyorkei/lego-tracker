// Which commit a deployed copy was built from (LT.REFRESH-STRIP.429), so the
// website or the installed Chrome app can be checked against origin/main. Pure
// and shared: the page reads the commit its bundle was built from (vite.config.ts
// defines it), and GET /api/version answers what the server was deployed from, so
// a stale installed copy (an old service worker bundle) shows as a difference.

/** A commit as it is shown: the first 7 hex digits, lower case; anything else (dev, unknown) as it is. */
export function shortCommit(commit: string): string {
  return /^[0-9a-f]{7,40}$/i.test(commit) ? commit.slice(0, 7).toLowerCase() : commit;
}

/**
 * The commit a hosting environment says it was built from: Vercel's, else GitHub
 * Actions', else null. Only a real hash counts, so an empty or odd value is "unknown".
 */
export function commitFromEnv(env: Record<string, string | undefined>): string | null {
  for (const name of ['VERCEL_GIT_COMMIT_SHA', 'GITHUB_SHA']) {
    const value = env[name]?.trim();
    if (value && /^[0-9a-f]{7,40}$/i.test(value)) return value.toLowerCase();
  }
  return null;
}

/** What the page was built from. `commit` is a full or short hash, or 'dev' (a dev server, a test). */
export interface BuildInfo {
  commit: string;
  /** ISO time of the build, or null when it is not known. */
  builtAt: string | null;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "23 Dec 2026 11:01 UTC", or '' for a time that is not one. */
export function buildTime(iso: string | null): string {
  const t = iso ? new Date(iso) : null;
  if (!t || Number.isNaN(t.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${t.getUTCDate()} ${MONTHS[t.getUTCMonth()]} ${t.getUTCFullYear()} ${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())} UTC`;
}

/** The marker's words: "Build 9d2c91f, 23 Dec 2026 11:01 UTC". */
export function buildLabel(info: BuildInfo): string {
  const when = buildTime(info.builtAt);
  return `Build ${shortCommit(info.commit)}${when ? `, ${when}` : ''}`;
}

export type BuildComparison = 'same' | 'differs' | 'unknown';

/**
 * Whether the page's build and the server's are the same commit. A dev build or a
 * server that does not know its commit is "unknown", never a difference.
 */
export function compareBuilds(page: string, server: string | null): BuildComparison {
  const a = shortCommit(page);
  const b = server ? shortCommit(server) : '';
  if (!/^[0-9a-f]{7}$/.test(a) || !/^[0-9a-f]{7}$/.test(b)) return 'unknown';
  return a === b ? 'same' : 'differs';
}
