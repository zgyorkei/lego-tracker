import type { LegoSet } from '../types';
import { wantsFigures } from './minifigureSeries';
import { mergeLookupName } from './setIdentity';
import { themeFill } from './theme';

/** A set's details as GET /api/lego/:setNumber answers them (SetDetails in lib/server-api.ts). */
export interface SetDetailsAnswer {
  name?: string | null;
  priceHuf?: number;
  image?: string | null;
  url?: string | null;
  isTemporary?: boolean;
  releaseDate?: string | null;
  /** The LEGO theme from Brickset, already grouped (lib/themes.ts); absent when not read or none. */
  theme?: string | null;
}

/**
 * What a set's details write after a lookup. Shared by the page's refresh
 * (App.tsx) and the local service's runs of the website's requests
 * (service/refresh.ts), so both write the same fields. Null when the answer
 * carries no price at all: then nothing is written. The set's theme joins the
 * write only while it has none (themeFill: the user's own choice and an earlier
 * lookup's are kept), so a set that has one costs nothing more.
 */
export function detailsRefreshWrites(
  set: Pick<LegoSet, 'name' | 'setNumber' | 'legoUrl' | 'legoPriceHuf' | 'theme'>,
  details: SetDetailsAnswer | null | undefined,
  now = Date.now()
): Partial<LegoSet> | null {
  if (!details || details.priceHuf === undefined) return null;
  const update: Partial<LegoSet> = {
    // A placeholder ("633412-1") never replaces a real name.
    name: mergeLookupName(details.name, set),
    ...(details.image ? { productImage: details.image } : {}),
    legoUrl: details.url || set.legoUrl,
    legoPriceError: false,
    isTemporary: details.isTemporary || false,
    releaseDate: details.releaseDate || null,
    hasFetchedLegoInfo: true,
    lastLegoPriceRefreshTime: now,
    ...themeFill(set, details.theme),
  };
  if (details.priceHuf > 0 || !set.legoPriceHuf) update.legoPriceHuf = details.priceHuf;
  return update;
}

/**
 * Whether a set's lookup also reads its minifigures (a minifigure series, told
 * by its number or name, or a long item number): `wantsFigures` in
 * minifigureSeries.ts, so the page and the local service ask alike.
 */
export function wantsMinifigures(set: Pick<LegoSet, 'name' | 'setNumber'>, name: string): boolean {
  return wantsFigures(set, name);
}
