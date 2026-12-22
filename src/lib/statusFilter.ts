import type { LegoSet, Status } from '../types';

/**
 * The All / Planned / Purchased filter of the set list (LT.PHONE.BOTTOM-MENU).
 *
 * One list, two places it can be switched: the segmented control in the page
 * header (desktop layout, the Chrome app in a PC-sized window) and the fixed
 * bottom bar on a phone (below 768 px, like SmakMal's). Both read this list, so
 * the choices and their words cannot drift apart.
 */
export type StatusFilter = Status | 'all';

export interface StatusFilterOption {
  id: StatusFilter;
  /** The word on the button, on the segmented control and under the bottom bar's icon. */
  label: string;
}

export const STATUS_FILTERS: readonly StatusFilterOption[] = [
  { id: 'all', label: 'All' },
  { id: 'planned', label: 'Planned' },
  { id: 'ordered', label: 'Purchased' },
];

/** The sets the filter shows, in their given order. */
export function filterSetsByStatus<T extends Pick<LegoSet, 'status'>>(
  sets: readonly T[],
  filter: StatusFilter
): T[] {
  return filter === 'all' ? [...sets] : sets.filter((s) => s.status === filter);
}
