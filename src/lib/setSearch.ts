import type { LegoSet, Minifigure, MinifigureStatus } from '../types';
import { baseSetNumber } from './retiring';

// The header's set search (docs/proposals/lt-set-search, choice A): finds a set
// by number or by part of its name in every list the app keeps (planned,
// purchased, gift registries) and a figure in a series checklist, so the user
// can see at a glance whether something is already there. Pure and
// synchronous: it works from the loaded data, so nothing is fetched per
// keystroke.

/** Lower case, accents removed: "Barad-dûr" folds to "barad-dur". */
export const fold = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** The a-z0-9 words of a text, folded. */
export const words = (s: string): string[] =>
  fold(s)
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

/**
 * The bare set number in a query ("71054", "#71054", "71054-1"), or null when
 * the query is not a number: three to seven digits, an optional "-1" style
 * suffix.
 */
export const numberOf = (q: string): string | null => {
  const m = q.trim().match(/^#?(\d{3,7})(?:-\d{1,2})?$/);
  return m ? m[1] : null;
};

/** A set of a gift registry as the registry stored it (a world-readable snapshot). */
export interface SearchRegistrySet {
  id: string;
  setNumber: string;
  name: string;
}

/** One gift registry with who reserved what, keyed by the registry set's id. */
export interface SearchRegistry {
  id: string;
  title: string;
  sets: SearchRegistrySet[];
  reservations: Record<string, string>;
}

export interface RegistryHit {
  registryId: string;
  title: string;
  setId: string;
  setNumber: string;
  name: string;
  /** Who reserved it, or null when nobody did. */
  reservedBy: string | null;
}

export interface FigureHit {
  set: LegoSet;
  figure: Minifigure;
  /** What the checklist says; "none" when the figure is not marked. */
  status: MinifigureStatus;
}

export interface SetSearchResult {
  /** The trimmed query. */
  query: string;
  /** The bare number when the query is one. */
  num: string | null;
  planned: LegoSet[];
  purchased: LegoSet[];
  /** One entry per registry that holds a match, in the order given. */
  registries: { registryId: string; title: string; hits: RegistryHit[] }[];
  figures: FigureHit[];
  /** Nothing in the lists answers the query: offer to add it. */
  notAdded: boolean;
}

export interface SetSearchInput {
  sets: readonly LegoSet[];
  registries?: readonly SearchRegistry[];
}

/** The label each checklist state gets in the drop list. */
export const FIGURE_STATUS_LABEL: Record<MinifigureStatus, string> = {
  wanted: 'Wanted figure',
  got: 'Collected figure',
  none: 'In checklist, not marked',
};

/**
 * Every term must start some word of the text, so "dragon pal" finds "Dragonborn
 * Paladin" and a number is never matched in the middle of another.
 */
const matchesName = (terms: string[], text: string): boolean => {
  if (terms.length === 0) return false;
  const w = words(text);
  return terms.every((t) => w.some((x) => x.startsWith(t)));
};

/** The result for a query, or null for an empty one (the list stays shut). */
export function searchSets(rawQuery: string, input: SetSearchInput): SetSearchResult | null {
  const query = rawQuery.trim();
  if (!query) return null;
  const num = numberOf(query);
  const terms = words(query);
  const matches = (setNumber: string, name: string): boolean =>
    num ? baseSetNumber(setNumber).startsWith(num) : matchesName(terms, name);

  const sets = input.sets.filter((s) => matches(s.setNumber, s.name));
  const planned = sets.filter((s) => s.status === 'planned');
  const purchased = sets.filter((s) => s.status === 'ordered');

  const registries: SetSearchResult['registries'] = [];
  for (const r of input.registries ?? []) {
    const hits: RegistryHit[] = r.sets
      .filter((s) => matches(s.setNumber, s.name))
      .map((s) => ({
        registryId: r.id,
        title: r.title,
        setId: s.id,
        setNumber: s.setNumber,
        name: s.name,
        reservedBy: r.reservations[s.id] ?? null,
      }));
    if (hits.length > 0) registries.push({ registryId: r.id, title: r.title, hits });
  }

  const figures: FigureHit[] = [];
  if (!num) {
    for (const set of input.sets) {
      for (const figure of set.minifigures ?? []) {
        if (matchesName(terms, figure.name)) {
          figures.push({ set, figure, status: set.minifiguresStatus?.[figure.id] ?? 'none' });
        }
      }
    }
  }

  // A number is "not added" when no set carries exactly it. A short prefix
  // (three or four digits) that still finds sets is a browse, not a miss: the
  // user has not typed a whole number yet. A name is a miss when nothing at all
  // answers it.
  const exact = num ? input.sets.some((s) => baseSetNumber(s.setNumber) === num) : false;
  const notAdded = num
    ? !exact && (num.length >= 5 || sets.length === 0)
    : sets.length === 0 && figures.length === 0;

  return { query, num, planned, purchased, registries, figures, notAdded };
}

/** A piece of a text, and whether the query matched it. */
export interface HighlightSegment {
  text: string;
  on: boolean;
}

/**
 * The text cut into pieces with each matched word start (or number start)
 * marked. Folding runs per character, so an accent never shifts the marks.
 */
export function highlight(text: string, rawQuery: string): HighlightSegment[] {
  const num = numberOf(rawQuery);
  const terms = num ? [num] : words(rawQuery);
  if (terms.length === 0 || text === '') return [{ text, on: false }];

  let folded = '';
  const origin: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const f = fold(text[i]);
    for (let k = 0; k < f.length; k++) {
      folded += f[k];
      origin.push(i);
    }
  }

  const on = new Array<boolean>(text.length).fill(false);
  for (const t of terms) {
    // Terms are a-z0-9 only (words()), so they need no escaping.
    const re = new RegExp('(^|[^a-z0-9])(' + t + ')', 'g');
    let m: RegExpExecArray | null;
    while ((m = re.exec(folded))) {
      const start = m.index + m[1].length;
      for (let i = start; i < start + m[2].length; i++) on[origin[i]] = true;
    }
  }

  const out: HighlightSegment[] = [];
  for (let i = 0; i < text.length; i++) {
    const last = out[out.length - 1];
    if (last && last.on === on[i]) last.text += text[i];
    else out.push({ text: text[i], on: on[i] });
  }
  return out;
}
