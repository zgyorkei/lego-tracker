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

/**
 * The select's value for "sets with no theme yet". It starts with a control
 * character, which `tidy` strips from every theme the app stores, so no theme can
 * ever be spelt like it.
 */
export const NO_THEME = '\u001fnone';

// Control characters are dropped (a theme is one line of plain text), spacing is folded.
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/g;

const tidy = (s: unknown): string =>
  typeof s === 'string' ? s.replace(CONTROL_CHARS, ' ').replace(/\s+/g, ' ').trim() : '';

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

// LEGO.com writes its trademarks into the names ("Star Wars™", "Technic™", "LEGO® Icons"); a theme
// is plain text, so the marks go (LT.THEME-AUTO).
const TRADEMARK_MARKS = /[®™©]/g;

// The two sources (LEGO.com's own page, Brickset's) name a few themes differently. These are the
// names the app files them under, the ones the picked design drew (docs/proposals/themes-deals:
// "Marvel", "Icons", "Minifigures"), so a set read from either source lands in the same filter
// entry. Keyed by themeKey; every other name is kept as the source writes it. A Map, not an object
// literal: the key is a theme's lower-cased name, which the user can type, and an object would
// answer "constructor" or "__proto__" with a member it inherits from Object.prototype
// (LT.THEME-AUTO.FIX2). A Map has only the keys put in it.
const THEME_ALIASES: ReadonlyMap<string, string> = new Map([
  ['lego icons', 'Icons'],
  ['marvel super heroes', 'Marvel'],
  ['collectable minifigures', 'Minifigures'],
  ['collectible minifigures', 'Minifigures'],
]);

/**
 * The theme a set is filed under, from the source's theme and subtheme: the
 * user's small table (DC and Batman merged, Creator 3-in-1 on its own, which
 * Brickset shows only as the subtheme "3 in 1" of "Creator"), the few names the
 * two sources spell differently put on one (THEME_ALIASES), the trademark marks
 * LEGO.com adds left out, and every other theme as the source names it. ''
 * when the source names none.
 */
export function canonicalTheme(theme: unknown, subtheme: unknown = ''): string {
  const t = tidy(typeof theme === 'string' ? theme.replace(TRADEMARK_MARKS, '') : theme);
  if (!t) return '';
  const key = t.toLowerCase();
  if (DC_BATMAN_NAMES.has(key)) return THEME_DC_BATMAN;
  if (CREATOR_THREE_IN_ONE.test(t)) return THEME_CREATOR_3IN1;
  if (key === 'creator' && THREE_IN_ONE.test(tidy(subtheme))) return THEME_CREATOR_3IN1;
  return (THEME_ALIASES.get(key) ?? t).slice(0, THEME_MAX_LENGTH).trim();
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

/**
 * The sets of one theme (case-insensitively); every set for ALL_THEMES, and the
 * sets with no theme yet for NO_THEME. The order is kept.
 */
export function filterSetsByTheme<T extends ThemedSet>(sets: readonly T[], theme: string): T[] {
  if (theme === NO_THEME) return sets.filter((s) => !tidy(s.theme));
  const wanted = themeKey(theme);
  if (!wanted) return sets.slice();
  return sets.filter((s) => themeKey(s.theme) === wanted);
}

/**
 * The choice the select should hold now: the chosen theme while some set of the
 * whole collection still carries it (or still has none, for NO_THEME), else
 * ALL_THEMES, so a theme that vanished (its last set deleted or filed elsewhere)
 * does not leave the page filtered to nothing with no way to see why.
 */
export function resolveThemeChoice(sets: readonly ThemedSet[], choice: string): string {
  if (choice === ALL_THEMES) return ALL_THEMES;
  if (choice === NO_THEME) return countWithoutTheme(sets) > 0 ? NO_THEME : ALL_THEMES;
  const wanted = themeKey(choice);
  return sets.some((s) => themeKey(s.theme) === wanted) ? choice : ALL_THEMES;
}

/** What the select lists: the themes (with counts) and how many sets have none. */
export interface ThemeSelectOptions {
  themes: ThemeCount[];
  withoutTheme: number;
}

/**
 * The options for the sets the status filter shows, so each count is what choosing
 * it will list. The chosen theme stays in the list with its count (0 when the
 * status filter shows none of its sets) so the select never points at a missing
 * option.
 */
export function themeSelectOptions(
  scoped: readonly ThemedSet[],
  choice: string = ALL_THEMES
): ThemeSelectOptions {
  const themes = collectThemes(scoped);
  const wanted = themeKey(choice);
  if (choice !== NO_THEME && wanted && !themes.some((t) => themeKey(t.theme) === wanted)) {
    themes.push({ theme: choice, count: 0 });
  }
  return { themes, withoutTheme: countWithoutTheme(scoped) };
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
