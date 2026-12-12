import { describe, it, expect } from 'vitest';
import {
  DEFAULT_PRICE_SOURCES,
  MAX_PRICE_SOURCES,
  builtInLookupOf,
  ensureBrickLinkSources,
  isDesktopOnlySource,
  shopOf,
  shownPriceSources,
} from './priceSources';

type Source = { id: string; name: string; urlTemplate?: string; offeredDefaults?: string[] };

const ids = (list: readonly { id: string }[]) => list.map((s) => s.id);
const bricklinkOf = (list: readonly { id: string }[]) =>
  list.find((s) => s.id === 'bricklink') as { offeredDefaults?: string[] } | undefined;

// A list stored before kocka.hu was a default: no kocka, no marker.
const OLD_LIST: Source[] = [
  { id: 'amazon', name: 'Amazon EU' },
  { id: 'bricklink', name: 'BrickLink' },
  { id: 'arukereso', name: 'Arukereso' },
];
const ADDED = ['kocka', 'kockaaruhaz', 'tesco', 'alza'];

describe('kocka.hu as a default', () => {
  it('is in the defaults, in forints', () => {
    const kocka = DEFAULT_PRICE_SOURCES.find((s) => s.id === 'kocka');
    expect(kocka).toMatchObject({ name: 'kocka.hu', currency: 'HUF' });
    expect(ids(shownPriceSources(null))).toEqual([
      'amazon',
      'bricklink',
      'arukereso',
      'kocka',
      'kockaaruhaz',
      'tesco',
      'alza',
    ]);
  });

  it('is given to an existing list once, at its end, changing nothing else', () => {
    const custom: Source = { id: 'shop', name: 'My shop' };
    const next = ensureBrickLinkSources<Source>([...OLD_LIST, custom]);
    expect(ids(next)).toEqual(['amazon', 'bricklink', 'arukereso', 'shop', ...ADDED]);
    expect(next.find((s) => s.id === 'shop')).toBe(custom);
    expect(bricklinkOf(next)?.offeredDefaults).toEqual(ADDED);
  });

  it('is idempotent and never doubles kocka.hu', () => {
    const once = ensureBrickLinkSources<Source>(OLD_LIST);
    const twice = ensureBrickLinkSources(once);
    expect(twice).toEqual(once);
    expect(ids(twice).filter((id) => id === 'kocka')).toHaveLength(1);
  });

  it('keeps a kocka.hu the list already has where it is', () => {
    const list: Source[] = [{ id: 'kocka', name: 'kocka.hu' }, ...OLD_LIST];
    const next = ensureBrickLinkSources<Source>(list);
    expect(ids(next)).toEqual([
      'kocka',
      'amazon',
      'bricklink',
      'arukereso',
      'kockaaruhaz',
      'tesco',
      'alza',
    ]);
    expect(bricklinkOf(next)?.offeredDefaults).toEqual(ADDED);
  });

  it('stays removed once the user removes it', () => {
    const given = ensureBrickLinkSources<Source>(OLD_LIST);
    const removed = given.filter((s) => s.id !== 'kocka');
    const next = ensureBrickLinkSources(removed);
    expect(ids(next)).toEqual(['amazon', 'bricklink', 'arukereso', 'kockaaruhaz', 'tesco', 'alza']);
  });

  it('comes back with Reset Defaults', () => {
    expect(ids(ensureBrickLinkSources(DEFAULT_PRICE_SOURCES))).toContain('kocka');
  });

  it('waits while the list is full, then is given once there is room', () => {
    const full: Source[] = [
      ...OLD_LIST,
      ...Array.from({ length: MAX_PRICE_SOURCES - OLD_LIST.length }, (_, i) => ({
        id: `shop-${i}`,
        name: `Shop ${i}`,
      })),
    ];
    const asFull = ensureBrickLinkSources<Source>(full);
    expect(asFull).toHaveLength(MAX_PRICE_SOURCES);
    expect(ids(asFull)).not.toContain('kocka');
    expect(bricklinkOf(asFull)?.offeredDefaults).toBeUndefined();

    const withRoom = ensureBrickLinkSources(asFull.filter((s) => s.id !== 'shop-0'));
    expect(ids(withRoom).at(-1)).toBe('kocka');
    expect(withRoom).toHaveLength(MAX_PRICE_SOURCES);
  });

  it('keeps the BrickLink entry canonical apart from the marker', () => {
    const stale: Source[] = [{ id: 'bricklink', name: 'Renamed' }];
    const [bricklink] = ensureBrickLinkSources<Source>(stale);
    const def = DEFAULT_PRICE_SOURCES.find((s) => s.id === 'bricklink');
    expect(bricklink).toEqual({ ...def, offeredDefaults: ADDED });
  });

  it('ignores a malformed marker', () => {
    const odd = [
      { id: 'bricklink', name: 'BrickLink', offeredDefaults: 'kocka' as unknown as string[] },
    ];
    expect(ids(ensureBrickLinkSources<Source>(odd))).toEqual(['bricklink', ...ADDED]);
  });
});

describe('kockaaruhaz.hu as a default', () => {
  it('is in the defaults, in forints, with the shop search as its template', () => {
    expect(DEFAULT_PRICE_SOURCES.find((s) => s.id === 'kockaaruhaz')).toEqual({
      id: 'kockaaruhaz',
      name: 'kockaaruhaz.hu',
      urlTemplate: 'https://www.kockaaruhaz.hu/kereses?search_keywords={setNumber}',
      currency: 'HUF',
      color: '#f97316',
    });
  });

  it('is not given a second time to a list that has the shop as its own source', () => {
    const own: Source = {
      id: 'ka',
      name: 'KockaAruhaz',
      urlTemplate: 'https://kockaaruhaz.hu/kereses?search_keywords={setNumber}',
    };
    const next = ensureBrickLinkSources<Source>([...OLD_LIST, own]);
    expect(ids(next)).toEqual(['amazon', 'bricklink', 'arukereso', 'ka', 'kocka', 'tesco', 'alza']);
    expect(next.find((s) => s.id === 'ka')).toBe(own);
    expect(bricklinkOf(next)?.offeredDefaults).toEqual(ADDED);
  });

  it('still gives kocka.hu to a list with its own kocka.hu source, which only the lookup can read', () => {
    const own: Source = {
      id: 'mykocka',
      name: 'Kocka',
      urlTemplate: 'https://kocka.hu/{setNumber}',
    };
    expect(ids(ensureBrickLinkSources<Source>([...OLD_LIST, own]))).toContain('kocka');
  });
});

describe('Tesco as a default', () => {
  it('is in the defaults, in forints, with the online shop search as its template', () => {
    expect(DEFAULT_PRICE_SOURCES.find((s) => s.id === 'tesco')).toEqual({
      id: 'tesco',
      name: 'Tesco',
      urlTemplate: 'https://bevasarlas.tesco.hu/shop/hu-HU/search?query={setNumber}',
      currency: 'HUF',
      color: '#7c3aed',
    });
  });

  it('is not given a second time to a list that has its own Tesco source, which now gets the lookup', () => {
    const own: Source = {
      id: 'mytesco',
      name: 'Tesco',
      urlTemplate: 'https://bevasarlas.tesco.hu/groceries/hu-HU/search?query={setNumber}',
    };
    const next = ensureBrickLinkSources<Source>([...OLD_LIST, own]);
    expect(ids(next)).toEqual([
      'amazon',
      'bricklink',
      'arukereso',
      'mytesco',
      'kocka',
      'kockaaruhaz',
      'alza',
    ]);
    expect(builtInLookupOf(own)).toBe('tesco');
    expect(bricklinkOf(next)?.offeredDefaults).toEqual(ADDED);
  });

  it('is one of the lookups only a local browser runs', () => {
    expect(isDesktopOnlySource({ id: 'tesco' })).toBe(true);
    expect(isDesktopOnlySource({ id: 'x', urlTemplate: 'https://www.tesco.hu/{setNumber}' })).toBe(
      true
    );
    expect(isDesktopOnlySource({ id: 'kocka' })).toBe(false);
    expect(isDesktopOnlySource({ id: 'kockaaruhaz' })).toBe(false);
    expect(isDesktopOnlySource({ id: 'amazon', urlTemplate: 'https://www.amazon.de/' })).toBe(
      false
    );
  });
});

describe('alza.hu as a default', () => {
  it('is in the defaults, in forints, with the LEGO category as its address', () => {
    expect(DEFAULT_PRICE_SOURCES.find((s) => s.id === 'alza')).toEqual({
      id: 'alza',
      name: 'alza.hu',
      urlTemplate: 'https://www.alza.hu/jatekok/lego/18851136.htm',
      currency: 'HUF',
      color: '#0ea5e9',
    });
  });

  it('is given to an existing list once, after Tesco, and stays removed once removed', () => {
    const given = ensureBrickLinkSources<Source>(OLD_LIST);
    expect(ids(given).at(-1)).toBe('alza');
    expect(ids(given).indexOf('alza')).toBe(ids(given).indexOf('tesco') + 1);
    const removed = given.filter((s) => s.id !== 'alza');
    expect(ids(ensureBrickLinkSources(removed))).not.toContain('alza');
    expect(ids(ensureBrickLinkSources(DEFAULT_PRICE_SOURCES))).toContain('alza');
  });

  it('is not given a second time to a list that has its own alza.hu source, which gets the lookup', () => {
    const own: Source = {
      id: 'myalza',
      name: 'Alza',
      urlTemplate: 'https://www.alza.hu/search.htm?exps={setNumber}',
    };
    const next = ensureBrickLinkSources<Source>([...OLD_LIST, own]);
    expect(ids(next)).not.toContain('alza');
    expect(ids(next)).toContain('myalza');
    expect(builtInLookupOf(own)).toBe('alza');
    expect(bricklinkOf(next)?.offeredDefaults).toEqual(ADDED);
  });

  it('is read only by a local browser, never by the website', () => {
    expect(isDesktopOnlySource({ id: 'alza' })).toBe(true);
    expect(isDesktopOnlySource({ id: 'x', urlTemplate: 'https://www.alza.hu/{setNumber}' })).toBe(
      true
    );
    expect(isDesktopOnlySource({ id: 'x', urlTemplate: 'https://alza.cz/{setNumber}' })).toBe(
      false
    );
  });
});

describe('builtInLookupOf', () => {
  it('names the lookup by id', () => {
    expect(builtInLookupOf({ id: 'bricklink' })).toBe('bricklink');
    expect(builtInLookupOf({ id: 'kocka' })).toBe('kocka');
    expect(builtInLookupOf({ id: 'kockaaruhaz' })).toBe('kockaaruhaz');
    expect(builtInLookupOf({ id: 'tesco' })).toBe('tesco');
    expect(builtInLookupOf({ id: 'alza' })).toBe('alza');
  });

  it('reads a source the user made for alza.hu by its address, not one for another country', () => {
    expect(
      builtInLookupOf({
        id: 'mine',
        urlTemplate: 'https://www.alza.hu/search.htm?exps={setNumber}',
      })
    ).toBe('alza');
    expect(
      builtInLookupOf({
        id: 'mine',
        urlTemplate: 'https://www.alza.cz/search.htm?exps={setNumber}',
      })
    ).toBeNull();
  });

  it('reads a source the user made for kockaaruhaz.hu by its address', () => {
    expect(
      builtInLookupOf({
        id: 'mine',
        urlTemplate: 'https://www.kockaaruhaz.hu/kereses?search_keywords={setNumber}',
      })
    ).toBe('kockaaruhaz');
  });

  it('is null for a template source, or for fields that are not strings', () => {
    expect(
      builtInLookupOf({ id: 'amazon', urlTemplate: 'https://www.amazon.de/s?k={setNumber}' })
    ).toBeNull();
    expect(
      builtInLookupOf({ id: 42, urlTemplate: { href: 'https://kockaaruhaz.hu/' } })
    ).toBeNull();
    expect(builtInLookupOf({ id: 'shop', urlTemplate: 'not a url' })).toBeNull();
  });
});

describe('shopOf', () => {
  it('is the last two labels of the host', () => {
    expect(shopOf('https://www.kockaaruhaz.hu/kereses?search_keywords={setNumber}')).toBe(
      'kockaaruhaz.hu'
    );
    expect(shopOf('https://kocka.hu/kezdolap')).toBe('kocka.hu');
    expect(shopOf('nope')).toBe('');
    expect(shopOf(undefined)).toBe('');
  });
});
