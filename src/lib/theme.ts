import type { LegoSet } from '../types';
import { canonicalTheme, normalizeThemeInput, themeKey } from '../../lib/themes';

/**
 * The theme a details lookup found (Brickset's set page, grouped by
 * lib/themes.ts), as the update that files the set under it, only while the set
 * has none: a theme already there is the user's own choice or an earlier
 * lookup's, and the lookup never overwrites it ("my own choice winning"). Null
 * when there is nothing to write, so a set's document is not rewritten for it.
 * Shared by the page's refreshes (App.tsx, SetCard.tsx) and the local service's
 * runs (service/refresh.ts, through detailsRefreshWrites).
 */
export function themeFill(
  set: Pick<LegoSet, 'theme'>,
  found: unknown
): Pick<LegoSet, 'theme'> | null {
  if (themeKey(set.theme)) return null;
  const theme = canonicalTheme(found);
  return theme ? { theme } : null;
}

/** Whether a details lookup still wants the set's theme (the route's `skipTheme` is for a set that has it). */
export const wantsTheme = (set: Pick<LegoSet, 'theme'>): boolean => !themeKey(set.theme);

/**
 * The update for the user's own choice of a set's theme (the card's Theme
 * picker): what was typed, tidied and put in the spelling the collection already
 * uses (normalizeThemeInput). An empty entry sends the set back to "no theme", so
 * the next details refresh files it under the theme Brickset names. Null when the
 * set already has that theme, so nothing is written for it.
 */
export function themeUpdate(
  set: Pick<LegoSet, 'theme'>,
  typed: unknown,
  known: readonly string[] = []
): Pick<LegoSet, 'theme'> | null {
  const theme = normalizeThemeInput(typed, known);
  if (theme === (set.theme ?? '')) return null;
  return { theme };
}
