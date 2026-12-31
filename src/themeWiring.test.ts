import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEMO_SETS } from './demoData';
import { collectThemes } from '../lib/themes';

// LT.THEME-FILTER: the page filters its sets by LEGO theme and fills the theme in
// from the details lookup. App and SetCard cannot be mounted here, so their sources
// are read (as stripWiring.test.ts and priorityWiring.test.ts do).
const app = readFileSync(new URL('./App.tsx', import.meta.url), 'utf8');
const card = readFileSync(new URL('./components/SetCard.tsx', import.meta.url), 'utf8');
const css = readFileSync(new URL('./index.css', import.meta.url), 'utf8');
// The Looks (the colour palette) live in the Settings view since LT.PHONE.SETTINGS.MAKE.
const settings = readFileSync(new URL('./components/SettingsView.tsx', import.meta.url), 'utf8');
const filterSelect = readFileSync(
  new URL('./components/ThemeFilterSelect.tsx', import.meta.url),
  'utf8'
);

describe('the theme filter in the toolbar', () => {
  it('is a select beside the sort one (ThemeFilterSelect), with "All themes" first', () => {
    expect(app).toMatch(/aria-label="Sort sets by"[\s\S]*?<\/select>[\s\S]*?<ThemeFilterSelect/);
    expect(filterSelect).toContain('aria-label="Filter by theme"');
    expect(filterSelect).toContain('<option value={ALL_THEMES}>All themes</option>');
  });

  it('lists the themes of the status-filtered sets, with a "No theme yet" entry', () => {
    expect(app).toMatch(/themeSelectOptions\(statusSets, themeChoice\)/);
    expect(app).toMatch(/statusSets = useMemo\(\(\) => filterSetsByStatus\(activeSets, filter\)/);
    expect(app).toMatch(/options=\{themeOptions\}/);
    expect(filterSelect).toMatch(/<option value=\{NO_THEME\}>No theme yet/);
  });

  it('combines with the status filter and the sort, in one memo', () => {
    expect(app).toMatch(
      /filterSetsByTheme\(statusSets, themeChoice\)\.sort\(compareSets\(sortBy\)\)/
    );
  });

  it('drops a theme that no set carries any more', () => {
    expect(app).toMatch(/resolveThemeChoice\(activeSets, themeFilter\)/);
    expect(app).toMatch(/if \(themeChoice !== themeFilter\) setThemeFilter\(themeChoice\)/);
  });

  it('is called Theme, never Line, and the look switcher is called Looks', () => {
    expect(app).not.toMatch(/Product line|>Line</);
    expect(settings).toContain('aria-label="Looks"');
    expect(settings).toContain('title="Looks"');
    expect(app).not.toContain('aria-label="Looks"');
    expect(app).not.toContain('Change Theme');
    expect(app).not.toContain('Select Theme');
  });
});

describe('the details lookup fills the theme', () => {
  it('Update All asks the route for the theme only for a set that has none', () => {
    expect(app).toMatch(
      /`\/api\/lego\/\$\{set\.setNumber\}\$\{wantsTheme\(set\) \? '' : '\?skipTheme=true'\}`/
    );
  });

  it("the card's info refresh asks for it only while the set has none, and files it through themeFill", () => {
    expect(card).toMatch(/const skipTheme = !\(updateInfo && wantsTheme\(set\)\)/);
    expect(card).toContain("${skipTheme ? '&skipTheme=true' : ''}");
    expect(card).toMatch(/Object\.assign\(updates, themeFill\(set, data\.theme\)\)/);
  });
});

describe("the card's theme chip", () => {
  it('opens the Theme dialog when the card is editable, and is a plain label in Demo Mode', () => {
    expect(card).toMatch(
      /onClick=\{\(\) => setShowThemePicker\(true\)\}[\s\S]{0,200}title="Change theme"/
    );
    expect(card).toMatch(/set\.theme \? \(\s*readOnly \? \(\s*<span className="theme-chip"/);
    expect(card).toMatch(/\{showThemePicker && !readOnly && \(/);
    expect(css).toContain('.theme-chip {');
  });

  it("saves through onUpdate (themeUpdate), the card's one path for its editable fields", () => {
    expect(card).toMatch(
      /const chooseTheme = \(typed: string\) => \{[\s\S]*?themeUpdate\(set, typed, themes\)[\s\S]*?onUpdate\(set\.id, updates\)/
    );
    expect(card).toMatch(
      /<ThemePicker value=\{set\.theme\} themes=\{themes\} onChoose=\{chooseTheme\}/
    );
  });

  it("gets the collection's themes from App as one memoised array, so React.memo holds", () => {
    expect(app).toMatch(/knownThemes = useMemo\(\(\) => collectThemes\(activeSets\)\.map/);
    expect(app).toMatch(/themes=\{knownThemes\}/);
    expect(card).toMatch(/themes = NO_THEMES/);
  });
});

describe('Demo Mode', () => {
  it('gives every demo set a theme, so the filter has something to show', () => {
    expect(DEMO_SETS.every((s) => (s.theme ?? '').length > 0)).toBe(true);
    expect(collectThemes(DEMO_SETS).length).toBeGreaterThan(3);
  });
});
