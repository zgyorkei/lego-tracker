import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// LT.THEME-AUTO: the backfill's rules are tested in lib/themeBackfill.test.ts; App and the hook
// cannot be mounted here, so their sources are read (as themeWiring.test.ts does) for the wiring
// that keeps it polite: the sets' own update, the lookup routes, no timer that polls, no Demo Mode.
const app = readFileSync(new URL('./App.tsx', import.meta.url), 'utf8');
const hook = readFileSync(new URL('./hooks/useThemeBackfill.ts', import.meta.url), 'utf8');

describe('the theme backfill in the page', () => {
  it('runs on the backend sets with useSets updateSet, never in Demo Mode, before the sets load or after a load error', () => {
    expect(app).toContain("import { useThemeBackfill } from './hooks/useThemeBackfill';");
    expect(app).toMatch(
      /useThemeBackfill\(\s*sets,\s*updateSet,\s*!isDemoMode && !loading && !setsError && user != null\s*\)/
    );
  });

  it('reads through the lookup routes (the local service when it runs, else the website), never Gemini of its own', () => {
    expect(hook).toContain("import { lookupFetch } from '../lib/platform';");
    expect(hook).toMatch(/readTheme\(setNumber, \(path\) => lookupFetch\(path\)\)/);
    expect(hook).not.toMatch(/gemini/i);
  });

  it('writes through the same update the cards use, and keeps its record on the device', () => {
    expect(hook).toMatch(/save: \(id, update\) => updateRef\.current\(id, update\)/);
    expect(hook).toContain('THEME_TRIED_KEY');
    expect(hook).not.toMatch(/getDb\(|lib\/firebase|firebase\/firestore/);
  });

  it('does not poll: one timeout per batch, and a new one only while sets are due and the page is visible', () => {
    expect(hook).not.toContain('setInterval');
    expect(hook).toContain("document.addEventListener('visibilitychange', onVisible)");
    expect(hook).toMatch(/document\.removeEventListener\('visibilitychange', onVisible\)/);
    // The next batch is scheduled only while the page is visible and a set is still due
    // (`dueNow` is countThemeBackfill over the sets as they are now).
    expect(hook).toMatch(
      /if \(!pageHidden\(\) && dueNow\(\) > 0\) schedule\(BACKFILL_BATCH_PAUSE_MS\)/
    );
    expect(hook).toMatch(/const dueNow = \(\) =>\s*countThemeBackfill\(/);
  });
});
