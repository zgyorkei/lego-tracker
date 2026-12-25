// LEGO themes (LT.THEME-FILTER): the one theme a set carries, how the sources'
// names are grouped, and the filter over a collection. Pure, no imports, so the
// server (the Brickset reader), the page (the filter, the picker) and the local
// service (the details refresh) share one rule.
//
// "Theme" here is LEGO's own word for a product range (Star Wars, Ideas, Icons).
// It is not the app's look switcher, which is the "Looks" button.

/** The longest theme kept (the field is free text when the user types one). */
export const THEME_MAX_LENGTH = 60;

/** The select's value for "every theme": no theme filter. */
export const ALL_THEMES = '';

/** What the grouping table makes of the sources' names (the user's own table, Q5). */
export const THEME_DC_BATMAN = 'DC / Batman';
export const THEME_CREATOR_3IN1 = 'Creator 3-in-1';

const tidy = (s: unknown): string =>
  typeof s === 'string' ? s.replace(/\s+/g, ' ').trim() : '';

/** The comparison form of a theme: case and spacing folded, so "IDEAS" and "Ideas" are one. */
export const themeKey = (theme: string | null | undefined): string => tidy(theme).toLowerCase();

// Brickset names whose sets all go under "DC / Batman". Only the names the user
// merged (DC and Batman): other Batman-flavoured themes stay as their source
// names them.
const DC_BATMAN_NAMES = new Set(['dc comics super heroes', 'dc super heroes', 'dc', 'batman']);

// "3 in 1", "3-in-1", "3in1" as Brickset writes the subtheme.
const THREE_IN_ONE = /^3\s*-?\s*in\s*-?\s*1$/i;
// A theme that already carries the range in its name ("Creator 3-in-1").
const CREATOR_THREE_IN_ONE = /^creator\s+3\s*-?\s*in\s*-?\s*1$/i;

/**
 * The theme a set is filed under, from the source's theme and subtheme: the
 * user's small table (DC and Batman merged, Creator 3-in-1 on its own, which
 * Brickset shows only as the subtheme "3 in 1" of "Creator"), and every other
 * theme as the source names it. '' when the source names none.
 */
export function canonicalTheme(theme: unknown, subtheme: unknown = ''): string {
  const t = tidy(theme);
  if (!t) return '';
  const key = t.toLowerCase();
  if (DC_BATMAN_NAMES.has(key)) return THEME_DC_BATMAN;
  if (CREATOR_THREE_IN_ONE.test(t)) return THEME_CREATOR_3IN1;
  if (key === 'creator' && THREE_IN_ONE.test(tidy(subtheme))) return THEME_CREATOR_3IN1;
  return t.slice(0, THEME_MAX_LENGTH).trim();
}

/**
 * What the user typed as a set's theme, made storable: spacing tidied, cut to
 * THEME_MAX_LENGTH, the grouping table applied (so typing "Batman" files under
 * "DC / Batman" like the sets that came from Brickset), and the spelling of a
 * theme the collection already has reused, so "ideas" joins "IDEAS" instead of
 * making a second entry. '' when nothing is left (the set goes back to the
 * theme Brickset names).
 */
export function normalizeThemeInput(input: unknown, known: readonly string[] = []): string {
  const typed = canonicalTheme(tidy(input).slice(0, THEME_MAX_LENGTH));
  if (!typed) return '';
  const wanted = themeKey(typed);
  return known.find((k) => themeKey(k) === wanted) ?? typed;
}

/** What a set needs to be filed: its stored theme. */
export interface ThemedSet {
  theme?: string | null;
}

/** A theme present in the collection and how many sets carry it. */
export interface ThemeCount {
  theme: string;
  count: number;
}

/**
 * The themes present in a list of sets, with their counts: biggest first, ties
 * by name. Sets spelling a theme differently ("IDEAS", "Ideas") count as one,
 * shown in the spelling most of them use (ties: the one sorting first). Sets
 * with no theme are not a theme: `countWithoutTheme` counts them.
 */
export function collectThemes(sets: readonly ThemedSet[]): ThemeCount[] {
  const groups = new Map<string, { count: number; spellings: Map<string, number> }>();
  for (const set of sets) {
    const theme = tidy(set.theme);
    if (!theme) continue;
    const key = theme.toLowerCase();
    const group = groups.get(key) ?? { count: 0, spellings: new Map<string, number>() };
    group.count += 1;
    group.spellings.set(theme, (group.spellings.get(theme) ?? 0) + 1);
    groups.set(key, group);
  }
  const rows: ThemeCount[] = [];
  for (const { count, spellings } of groups.values()) {
    const spelling = [...spellings.entries()].sort(
      (a, b) => b[1] - a[1] || a[0].localeCompare(b[0])
    )[0][0];
    rows.push({ theme: spelling, count });
  }
  return rows.sort((a, b) => b.count - a.count || a.theme.localeCompare(b.theme));
}

/** How many of the sets have no theme yet (a details refresh fills it). */
export const countWithoutTheme = (sets: readonly ThemedSet[]): number =>
  sets.filter((s) => !tidy(s.theme)).length;

/** The sets of one theme (case-insensitively); every set for ALL_THEMES. The order is kept. */
export function filterSetsByTheme<T extends ThemedSet>(sets: readonly T[], theme: string): T[] {
  const wanted = themeKey(theme);
  if (!wanted) return sets.slice();
  return sets.filter((s) => themeKey(s.theme) === wanted);
}

// The colours of the themes the design drew (docs/proposals/themes-deals); any
// other theme gets one from its name, so a theme keeps its colour everywhere
// and between visits.
const KNOWN_COLORS: Record<string, string> = {
  'star wars': '#facc15',
  ideas: '#0ea5e9',
  'dc / batman': '#1d4ed8',
  marvel: '#dc2626',
  'marvel super heroes': '#dc2626',
  'creator 3-in-1': '#f59e0b',
  icons: '#7c3aed',
  technic: '#475569',
  'harry potter': '#92400e',
  'the lord of the rings': '#15803d',
  'lord of the rings': '#15803d',
  minifigures: '#db2777',
};

const FALLBACK_COLORS = [
  '#0891b2',
  '#be185d',
  '#4d7c0f',
  '#9333ea',
  '#c2410c',
  '#0f766e',
  '#4338ca',
  '#a16207',
];

/** A theme's dot colour: the design's for the themes it drew, else one picked by the name. */
export function themeColor(theme: string): string {
  const key = themeKey(theme);
  const known = KNOWN_COLORS[key];
  if (known) return known;
  let h = 0;
  for (let i = 0; i < key.length; i += 1) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return FALLBACK_COLORS[h % FALLBACK_COLORS.length];
}

/**
 * The option text of the theme select: the name and how many sets carry it.
 * The sets in the count are the ones the status filter already shows, so the
 * number matches what choosing it will list.
 */
export const themeOptionLabel = ({ theme, count }: ThemeCount): string => `${theme} (${count})`;
