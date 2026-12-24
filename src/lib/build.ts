// The commit and time this bundle was built (vite.config.ts defines them at build
// time). A dev server and the tests have neither: 'dev' and no time.

import { buildLabel, type BuildInfo } from '../../lib/buildInfo';

export const BUILD: BuildInfo = {
  commit: typeof __BUILD_COMMIT__ === 'string' ? __BUILD_COMMIT__ : 'dev',
  builtAt: typeof __BUILD_TIME__ === 'string' ? __BUILD_TIME__ : null,
};

/** The line shown on the page and in the storage dialog. */
export const BUILD_LABEL = buildLabel(BUILD);

export interface ServerBuild {
  commit: string | null;
}

/** What the server says it was deployed from (GET /api/version); null when it does not answer or knows nothing. */
export async function fetchServerBuild(f: typeof fetch = fetch): Promise<ServerBuild | null> {
  try {
    const res = await f('/api/version', { cache: 'no-store' });
    if (!res.ok) return null;
    const body = (await res.json()) as { commit?: unknown };
    return { commit: typeof body.commit === 'string' ? body.commit : null };
  } catch {
    return null;
  }
}
