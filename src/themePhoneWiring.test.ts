import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// LT.THEME.PHONE-MISSING: on the phone the sets got no theme and the theme filter did not show.
// App and the hooks cannot be mounted here, so their sources are read (as themeWiring.test.ts does).
const app = readFileSync(new URL('./App.tsx', import.meta.url), 'utf8');
const hook = readFileSync(new URL('./hooks/useThemeBackfill.ts', import.meta.url), 'utf8');
const staleHook = readFileSync(new URL('./hooks/useStaleBuild.ts', import.meta.url), 'utf8');
const sw = readFileSync(new URL('./sw.ts', import.meta.url), 'utf8');
const filterSelect = readFileSync(
  new URL('./components/ThemeFilterSelect.tsx', import.meta.url),
  'utf8'
);

describe('the theme select is never invisible', () => {
  it('App hands the select the size of the status-filtered list, not "does a set have a theme"', () => {
    expect(app).toMatch(/<ThemeFilterSelect\s+scopedCount=\{statusSets\.length\}/);
    expect(app).not.toMatch(/themeOptions\.themes\.length > 0 \|\| themeChoice !== ALL_THEMES/);
  });

  it('the select hides only on an empty list with no theme chosen, and keeps "No theme yet (n)"', () => {
    expect(filterSelect).toContain('if (scopedCount <= 0 && value === ALL_THEMES) return null;');
    expect(filterSelect).toMatch(/options\.withoutTheme > 0 \|\| value === NO_THEME/);
  });
});

describe('the fill says where it is', () => {
  it("App keeps the hook's status and shows the line under the toolbar, outside Demo Mode", () => {
    expect(app).toMatch(/const themeBackfill = useThemeBackfill\(/);
    expect(app).toMatch(
      /!isDemoMode && \(\s*<ThemeBackfillLineView status=\{themeBackfill\.status\} onStart=\{themeBackfill\.start\} \/>/
    );
  });

  it('the line comes after the toolbar and before the service panel', () => {
    expect(app).toMatch(/<ThemeBackfillLineView[\s\S]*?<ServiceRefreshPanel/);
  });

  it('the hook starts at once on the button, and a refused write waits for it', () => {
    expect(hook).toMatch(/startRef\.current = \(\) => \{/);
    expect(hook).toMatch(/stickyRef\.current = null;/);
    expect(hook).toContain("problem === 'refused' || problem === 'save-failed'");
    expect(hook).toMatch(/if \(pageHidden\(\) \|\| stickyRef\.current\) return;/);
  });

  it('the hook uses the v2 record and drops the old one', () => {
    expect(hook).toContain('THEME_TRIED_OLD_KEYS');
    expect(hook).toMatch(/removeStored\(key\)/);
  });

  it('it never polls: timers only for the start delay and the pause between batches', () => {
    expect(hook).not.toContain('setInterval');
  });
});

describe('a page that stays open learns of a newer build', () => {
  it('App shows the bar at the very top, above the data-source banner', () => {
    expect(app).toMatch(/<NewVersionBar \/>\s*\{!isDemoMode && \(\s*<DataSourceBanner/);
  });

  it('the hook asks /api/version when the page opens and when it becomes visible, never on a timer', () => {
    expect(staleHook).toContain("document.addEventListener('visibilitychange', check)");
    expect(staleHook).toContain('staleCheckDue(lastAt, now)');
    expect(staleHook).not.toContain('setInterval');
  });

  it("the worker still takes an update over at once; only the page reload is the user's", () => {
    expect(sw).toContain("update: 'auto'");
  });
});
