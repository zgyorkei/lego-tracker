import { describe, it, expect } from 'vitest';
import {
  ALL_THEMES,
  NO_THEME,
  THEME_CREATOR_3IN1,
  THEME_DC_BATMAN,
  THEME_MAX_LENGTH,
  canonicalTheme,
  collectThemes,
  countWithoutTheme,
  filterSetsByTheme,
  normalizeThemeInput,
  resolveThemeChoice,
  themeColor,
  themeKey,
  themeOptionLabel,
  themeSelectOptions,
} from './themes.js';

describe('canonicalTheme', () => {
  it('keeps a theme as the source names it', () => {
    expect(canonicalTheme('Star Wars')).toBe('Star Wars');
    expect(canonicalTheme('Ideas')).toBe('Ideas');
    expect(canonicalTheme('Speed Champions', 'Ferrari')).toBe('Speed Champions');
    expect(canonicalTheme('Icons', 'Ultimate Collector Series')).toBe('Icons');
  });

  // LT.THEME-AUTO: LEGO.com's own page is a source now, and it writes its trademarks into the names.
  it("leaves LEGO.com's trademark marks out", () => {
    expect(canonicalTheme('Star Wars™')).toBe('Star Wars');
    expect(canonicalTheme('Technic™')).toBe('Technic');
    expect(canonicalTheme('LEGO® Icons')).toBe('Icons');
    expect(canonicalTheme('™')).toBe('');
  });

  it('puts the names the two sources spell differently on one', () => {
    // Brickset: "Marvel Super Heroes" and "Collectable Minifigures"; LEGO.com: "Marvel", "LEGO(R) Icons",
    // "Minifigures". One filter entry each, the names the picked design drew.
    expect(canonicalTheme('Marvel Super Heroes')).toBe('Marvel');
    expect(canonicalTheme('Marvel')).toBe('Marvel');
    expect(canonicalTheme('Collectable Minifigures')).toBe('Minifigures');
    expect(canonicalTheme('Minifigures')).toBe('Minifigures');
    expect(canonicalTheme('LEGO Icons')).toBe('Icons');
    expect(canonicalTheme('Icons')).toBe('Icons');
    expect(themeKey(canonicalTheme('MARVEL SUPER HEROES'))).toBe(
      themeKey(canonicalTheme('Marvel'))
    );
  });

  it("merges LEGO.com's DC and Batman names like Brickset's", () => {
    expect(canonicalTheme('Batman™')).toBe(THEME_DC_BATMAN);
    expect(canonicalTheme('DC')).toBe(THEME_DC_BATMAN);
    expect(canonicalTheme('Creator 3-in-1')).toBe(THEME_CREATOR_3IN1);
  });

  it('merges DC and Batman into one theme', () => {
    expect(canonicalTheme('DC Comics Super Heroes', 'Batman Returns')).toBe(THEME_DC_BATMAN);
    expect(canonicalTheme('Batman')).toBe(THEME_DC_BATMAN);
    expect(canonicalTheme('dc super heroes')).toBe(THEME_DC_BATMAN);
    expect(canonicalTheme('  DC   Comics Super Heroes ')).toBe(THEME_DC_BATMAN);
  });

  it('files Creator 3-in-1 on its own, read from the subtheme', () => {
    expect(canonicalTheme('Creator', '3 in 1')).toBe(THEME_CREATOR_3IN1);
    expect(canonicalTheme('Creator', '3-in-1')).toBe(THEME_CREATOR_3IN1);
    expect(canonicalTheme('creator', '3in1')).toBe(THEME_CREATOR_3IN1);
    expect(canonicalTheme('Creator 3-in-1')).toBe(THEME_CREATOR_3IN1);
  });

  it('leaves other Creator sets under Creator', () => {
    expect(canonicalTheme('Creator', 'Vehicles')).toBe('Creator');
    expect(canonicalTheme('Creator')).toBe('Creator');
    expect(canonicalTheme('Creator Expert', '3 in 1')).toBe('Creator Expert');
  });

  it('gives nothing for a missing or empty theme', () => {
    expect(canonicalTheme('')).toBe('');
    expect(canonicalTheme('   ')).toBe('');
    expect(canonicalTheme(undefined, '3 in 1')).toBe('');
    expect(canonicalTheme(null)).toBe('');
    expect(canonicalTheme(42)).toBe('');
  });

  it('cuts an absurdly long theme', () => {
    expect(canonicalTheme('x'.repeat(200)).length).toBe(THEME_MAX_LENGTH);
  });

  // LT.THEME-AUTO.FIX2: the alias is looked up by the theme's lower-cased name, which a user can type
  // or a page can name; the names Object.prototype has ("constructor", "__proto__") are not aliases.
  it('keeps a theme named like an Object.prototype member as it is, with no error', () => {
    expect(canonicalTheme('constructor')).toBe('constructor');
    expect(canonicalTheme('Constructor')).toBe('Constructor');
    expect(canonicalTheme('__proto__')).toBe('__proto__');
    expect(canonicalTheme('toString')).toBe('toString');
    expect(canonicalTheme('hasOwnProperty')).toBe('hasOwnProperty');
    expect(canonicalTheme('valueOf', 'constructor')).toBe('valueOf');
  });
});

describe('normalizeThemeInput', () => {
  it('keeps a typed theme named like an Object.prototype member (LT.THEME-AUTO.FIX2)', () => {
    expect(normalizeThemeInput('constructor')).toBe('constructor');
    expect(normalizeThemeInput(' __proto__ ')).toBe('__proto__');
    expect(normalizeThemeInput('CONSTRUCTOR', ['Constructor'])).toBe('Constructor');
  });

  it('tidies spacing and cuts the length', () => {
    expect(normalizeThemeInput('  Star    Wars ')).toBe('Star Wars');
    expect(normalizeThemeInput('y'.repeat(200)).length).toBe(THEME_MAX_LENGTH);
  });

  it('applies the grouping table to what is typed', () => {
    expect(normalizeThemeInput('batman')).toBe(THEME_DC_BATMAN);
  });

  it('reuses the spelling the collection already has', () => {
    expect(normalizeThemeInput('ideas', ['Star Wars', 'IDEAS'])).toBe('IDEAS');
    expect(normalizeThemeInput('IDEAS', ['Ideas'])).toBe('Ideas');
    expect(normalizeThemeInput('Seasonal', ['IDEAS'])).toBe('Seasonal');
  });

  it('is empty when nothing is typed (back to the theme the source names)', () => {
    expect(normalizeThemeInput('')).toBe('');
    expect(normalizeThemeInput('   ')).toBe('');
    expect(normalizeThemeInput(undefined)).toBe('');
  });
});

const sets = [
  { id: 'a', theme: 'Star Wars' },
  { id: 'b', theme: 'Star Wars' },
  { id: 'c', theme: 'IDEAS' },
  { id: 'd', theme: 'Ideas' },
  { id: 'e', theme: 'IDEAS' },
  { id: 'f', theme: THEME_DC_BATMAN },
  { id: 'g', theme: '' },
  { id: 'h' },
  { id: 'i', theme: null },
];

describe('collectThemes', () => {
  it('counts each theme, the biggest first, ties by name', () => {
    expect(collectThemes(sets)).toEqual([
      { theme: 'IDEAS', count: 3 },
      { theme: 'Star Wars', count: 2 },
      { theme: THEME_DC_BATMAN, count: 1 },
    ]);
  });

  it('groups spellings case-insensitively and shows the commonest one', () => {
    const rows = collectThemes([
      { theme: 'ideas' },
      { theme: 'Ideas' },
      { theme: 'Ideas' },
      { theme: 'IDEAS' },
    ]);
    expect(rows).toEqual([{ theme: 'Ideas', count: 4 }]);
  });

  it('breaks a tie between spellings by name, always the same one', () => {
    const a = collectThemes([{ theme: 'Icons' }, { theme: 'ICONS' }]);
    const b = collectThemes([{ theme: 'ICONS' }, { theme: 'Icons' }]);
    expect(a).toEqual(b);
    expect(a).toHaveLength(1);
  });

  it('breaks a tie between themes by name', () => {
    expect(collectThemes([{ theme: 'Technic' }, { theme: 'Icons' }]).map((r) => r.theme)).toEqual([
      'Icons',
      'Technic',
    ]);
  });

  it('gives nothing for sets with no theme or an empty list', () => {
    expect(collectThemes([])).toEqual([]);
    expect(collectThemes([{}, { theme: '' }, { theme: null }, { theme: '  ' }])).toEqual([]);
  });

  it('does not change the sets it is given', () => {
    const copy = JSON.parse(JSON.stringify(sets));
    collectThemes(sets);
    expect(sets).toEqual(copy);
  });
});

describe('countWithoutTheme', () => {
  it('counts the sets that have no theme yet', () => {
    expect(countWithoutTheme(sets)).toBe(3);
    expect(countWithoutTheme([])).toBe(0);
  });
});

describe('filterSetsByTheme', () => {
  it('keeps every set, in order, for no theme', () => {
    expect(filterSetsByTheme(sets, ALL_THEMES).map((s) => s.id)).toEqual(sets.map((s) => s.id));
    expect(filterSetsByTheme(sets, ALL_THEMES)).not.toBe(sets);
  });

  it('keeps only the sets of one theme, case-insensitively, in order', () => {
    expect(filterSetsByTheme(sets, 'ideas').map((s) => s.id)).toEqual(['c', 'd', 'e']);
    expect(filterSetsByTheme(sets, 'Star Wars').map((s) => s.id)).toEqual(['a', 'b']);
  });

  it('finds nothing for a theme no set has', () => {
    expect(filterSetsByTheme(sets, 'Technic')).toEqual([]);
  });

  it('combines with a status filter and a sort applied before or after it', () => {
    const list = [
      { id: '1', theme: 'Icons', status: 'planned', name: 'B' },
      { id: '2', theme: 'Icons', status: 'ordered', name: 'A' },
      { id: '3', theme: 'Technic', status: 'planned', name: 'C' },
    ];
    const planned = list.filter((s) => s.status === 'planned');
    const out = filterSetsByTheme(planned, 'Icons').sort((a, b) => a.name.localeCompare(b.name));
    expect(out.map((s) => s.id)).toEqual(['1']);
  });
});

describe('themeKey and themeColor', () => {
  it('folds case and spacing', () => {
    expect(themeKey('  Star   WARS ')).toBe('star wars');
    expect(themeKey(undefined)).toBe('');
    expect(themeKey(null)).toBe('');
  });

  it('keeps the design colours for the themes it drew', () => {
    expect(themeColor('Star Wars')).toBe('#facc15');
    expect(themeColor('IDEAS')).toBe('#0ea5e9');
    expect(themeColor(THEME_DC_BATMAN)).toBe('#1d4ed8');
    expect(themeColor(THEME_CREATOR_3IN1)).toBe('#f59e0b');
  });

  it('gives any other theme the same colour every time, whatever its case', () => {
    expect(themeColor('Ninjago')).toMatch(/^#[0-9a-f]{6}$/);
    expect(themeColor('Ninjago')).toBe(themeColor('NINJAGO'));
    expect(themeColor('Ninjago')).toBe(themeColor('Ninjago'));
  });
});

describe('themeOptionLabel', () => {
  it('shows the name and the count', () => {
    expect(themeOptionLabel({ theme: 'Star Wars', count: 3 })).toBe('Star Wars (3)');
  });
});

describe('the "no theme yet" choice', () => {
  it('lists only the sets that have no theme, in order', () => {
    expect(filterSetsByTheme(sets, NO_THEME).map((s) => s.id)).toEqual(['g', 'h', 'i']);
  });

  it('can never be spelt by a theme the app stores', () => {
    expect(normalizeThemeInput(NO_THEME)).not.toBe(NO_THEME);
    expect(canonicalTheme(NO_THEME)).not.toBe(NO_THEME);
    expect(canonicalTheme('Star\u0000Wars')).toBe('Star Wars');
  });
});

describe('resolveThemeChoice', () => {
  it('keeps all themes', () => {
    expect(resolveThemeChoice(sets, ALL_THEMES)).toBe(ALL_THEMES);
  });

  it('keeps a theme some set still carries, whatever its case', () => {
    expect(resolveThemeChoice(sets, 'ideas')).toBe('ideas');
    expect(resolveThemeChoice(sets, 'Star Wars')).toBe('Star Wars');
  });

  it('goes back to all themes once the theme has vanished from the collection', () => {
    expect(resolveThemeChoice(sets, 'Technic')).toBe(ALL_THEMES);
    expect(resolveThemeChoice([], 'Star Wars')).toBe(ALL_THEMES);
  });

  it('keeps "no theme yet" only while a set has none', () => {
    expect(resolveThemeChoice(sets, NO_THEME)).toBe(NO_THEME);
    expect(resolveThemeChoice([{ theme: 'Star Wars' }], NO_THEME)).toBe(ALL_THEMES);
  });
});

describe('themeSelectOptions', () => {
  it('lists the themes of the sets the status filter shows, with the sets that have none', () => {
    const o = themeSelectOptions(sets.slice(0, 7));
    expect(o.themes).toEqual([
      { theme: 'IDEAS', count: 3 },
      { theme: 'Star Wars', count: 2 },
      { theme: THEME_DC_BATMAN, count: 1 },
    ]);
    expect(o.withoutTheme).toBe(1);
  });

  it('keeps the chosen theme in the list with a count of 0 when none of the shown sets has it', () => {
    const o = themeSelectOptions([{ theme: 'Star Wars' }], 'Technic');
    expect(o.themes).toEqual([
      { theme: 'Star Wars', count: 1 },
      { theme: 'Technic', count: 0 },
    ]);
  });

  it('does not repeat the chosen theme when it is listed under another spelling', () => {
    const o = themeSelectOptions([{ theme: 'IDEAS' }], 'ideas');
    expect(o.themes).toEqual([{ theme: 'IDEAS', count: 1 }]);
  });

  it('adds nothing for "all themes" or "no theme yet"', () => {
    expect(themeSelectOptions([{ theme: 'Star Wars' }], ALL_THEMES).themes).toHaveLength(1);
    expect(themeSelectOptions([{ theme: 'Star Wars' }], NO_THEME).themes).toHaveLength(1);
  });
});
