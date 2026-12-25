import { describe, it, expect } from 'vitest';
import {
  ALL_THEMES,
  THEME_CREATOR_3IN1,
  THEME_DC_BATMAN,
  THEME_MAX_LENGTH,
  canonicalTheme,
  collectThemes,
  countWithoutTheme,
  filterSetsByTheme,
  normalizeThemeInput,
  themeColor,
  themeKey,
  themeOptionLabel,
} from './themes.js';

describe('canonicalTheme', () => {
  it('keeps a theme as the source names it', () => {
    expect(canonicalTheme('Star Wars')).toBe('Star Wars');
    expect(canonicalTheme('Ideas')).toBe('Ideas');
    expect(canonicalTheme('Marvel Super Heroes')).toBe('Marvel Super Heroes');
    expect(canonicalTheme('Icons', 'Ultimate Collector Series')).toBe('Icons');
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
});

describe('normalizeThemeInput', () => {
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
