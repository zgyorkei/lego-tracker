import { describe, expect, it } from 'vitest';
import type { LegoSet } from '../types';
import { fold, highlight, numberOf, searchSets, words, type SearchRegistry } from './setSearch';

const set = (setNumber: string, name: string, over: Partial<LegoSet> = {}): LegoSet =>
  ({ id: `id-${setNumber}`, setNumber, name, status: 'planned', ...over }) as LegoSet;

const SETS: LegoSet[] = [
  set('10305-1', "Lion Knights' Castle", { status: 'ordered' }),
  set('21348', "Dungeons & Dragons: Red Dragon's Tale"),
  set('10333-1', 'The Lord of the Rings: Barad-dûr'),
  set('31393', 'Forest Animals: Gray Wolf'),
  set('71047', 'Dungeons & Dragons Minifigures', {
    minifigures: [
      { id: '71047-1', name: 'Dwarf Barbarian', image: null },
      { id: '71047-2', name: 'Gith Warlock', image: null },
      { id: '71047-5', name: 'Halfling Druid', image: null },
    ],
    minifiguresStatus: { '71047-1': 'got', '71047-2': 'wanted' },
  }),
];

const REGISTRIES: SearchRegistry[] = [
  {
    id: 'tok1',
    title: "Anna's wishlist",
    sets: [
      { id: 'id-31393', setNumber: '31393', name: 'Forest Animals: Gray Wolf' },
      { id: 'id-10333-1', setNumber: '10333-1', name: 'The Lord of the Rings: Barad-dûr' },
    ],
    reservations: { 'id-31393': 'Grandma' },
  },
];

const numbers = (sets: LegoSet[]) => sets.map((s) => s.setNumber);

describe('fold, words and numberOf', () => {
  it('folds case and accents', () => {
    expect(fold('Barad-dûr')).toBe('barad-dur');
    expect(words("Lion Knights' Castle")).toEqual(['lion', 'knights', 'castle']);
  });

  it('reads a bare number with or without #, and with or without the -1 suffix', () => {
    expect(numberOf('71054')).toBe('71054');
    expect(numberOf('71054-1')).toBe('71054');
    expect(numberOf(' #71054-12 ')).toBe('71054');
    expect(numberOf('71')).toBeNull();
    expect(numberOf('12345678')).toBeNull();
    expect(numberOf('71054 wolf')).toBeNull();
    expect(numberOf('wolf')).toBeNull();
  });
});

describe('searchSets: a number', () => {
  it('finds a stored number with a suffix from the bare number, and the other way round', () => {
    expect(numbers(searchSets('10305', { sets: SETS })!.purchased)).toEqual(['10305-1']);
    expect(numbers(searchSets('10305-1', { sets: SETS })!.purchased)).toEqual(['10305-1']);
    expect(numbers(searchSets('#21348-1', { sets: SETS })!.planned)).toEqual(['21348']);
  });

  it('finds by the start of the number, so a short prefix browses', () => {
    const r = searchSets('103', { sets: SETS })!;
    expect(numbers(r.planned)).toEqual(['10333-1']);
    expect(numbers(r.purchased)).toEqual(['10305-1']);
    expect(r.notAdded).toBe(false);
  });

  it('says a whole number is not added when no set carries exactly it', () => {
    const r = searchSets('71054', { sets: SETS })!;
    expect(r.planned).toEqual([]);
    expect(r.purchased).toEqual([]);
    expect(r.notAdded).toBe(true);
    expect(r.num).toBe('71054');
  });

  it('does not say "not added" for a whole number that is in a list', () => {
    expect(searchSets('71047', { sets: SETS })!.notAdded).toBe(false);
    expect(searchSets('71047-1', { sets: SETS })!.notAdded).toBe(false);
  });

  it('says a five digit number is not added even when it is a prefix of another set', () => {
    const sets = [...SETS, set('310001', 'Longer number')];
    expect(searchSets('31000', { sets })!.notAdded).toBe(true);
  });

  it('says a short number with no match is not added', () => {
    expect(searchSets('999', { sets: SETS })!.notAdded).toBe(true);
  });

  it('does not search figures by number', () => {
    expect(searchSets('71047', { sets: SETS })!.figures).toEqual([]);
  });
});

describe('searchSets: a name', () => {
  it('finds part of a name, at the start of a word, in any case', () => {
    expect(numbers(searchSets('wolf', { sets: SETS })!.planned)).toEqual(['31393']);
    expect(numbers(searchSets('FOREST', { sets: SETS })!.planned)).toEqual(['31393']);
    expect(numbers(searchSets('cast', { sets: SETS })!.purchased)).toEqual(['10305-1']);
  });

  it('does not find the middle of a word', () => {
    expect(searchSets('olf', { sets: SETS })!.planned).toEqual([]);
  });

  it('wants every term to start some word, in any order', () => {
    expect(numbers(searchSets('dragon dungeons', { sets: SETS })!.planned)).toEqual([
      '21348',
      '71047',
    ]);
    expect(searchSets('dragon wolf', { sets: SETS })!.planned).toEqual([]);
  });

  it('ignores accents on both sides', () => {
    expect(numbers(searchSets('barad-dur', { sets: SETS })!.planned)).toEqual(['10333-1']);
    expect(numbers(searchSets('BARAD-DÛR', { sets: SETS })!.planned)).toEqual(['10333-1']);
    expect(numbers(searchSets('dûr', { sets: SETS })!.planned)).toEqual(['10333-1']);
  });

  it('splits purchased from planned', () => {
    const r = searchSets('lion', { sets: SETS })!;
    expect(r.planned).toEqual([]);
    expect(numbers(r.purchased)).toEqual(['10305-1']);
  });

  it('says nothing is added when no set and no figure answers', () => {
    const r = searchSets('hogwarts', { sets: SETS })!;
    expect(r.planned).toEqual([]);
    expect(r.purchased).toEqual([]);
    expect(r.figures).toEqual([]);
    expect(r.notAdded).toBe(true);
    expect(r.num).toBeNull();
  });

  it('treats a query with no letters or digits as no match, not as everything', () => {
    const r = searchSets('&&', { sets: SETS })!;
    expect(r.planned).toEqual([]);
    expect(r.notAdded).toBe(true);
  });

  it('returns null for an empty query', () => {
    expect(searchSets('', { sets: SETS })).toBeNull();
    expect(searchSets('   ', { sets: SETS })).toBeNull();
  });
});

describe('searchSets: figures in a series checklist', () => {
  it('finds a figure by name with the state its checklist gives it', () => {
    const r = searchSets('dwarf', { sets: SETS })!;
    expect(r.figures).toHaveLength(1);
    expect(r.figures[0]).toMatchObject({ status: 'got' });
    expect(r.figures[0].figure.id).toBe('71047-1');
    expect(r.figures[0].set.setNumber).toBe('71047');
    expect(r.notAdded).toBe(false);
  });

  it('calls an unmarked figure "none"', () => {
    expect(searchSets('halfling', { sets: SETS })!.figures[0].status).toBe('none');
    expect(searchSets('warlock', { sets: SETS })!.figures[0].status).toBe('wanted');
  });

  it('does not say "not added" when only a figure answers', () => {
    const r = searchSets('druid', { sets: SETS })!;
    expect(r.planned).toEqual([]);
    expect(r.figures).toHaveLength(1);
    expect(r.notAdded).toBe(false);
  });
});

describe('searchSets: gift registries', () => {
  it('names the registry of each match and who reserved it', () => {
    const r = searchSets('wolf', { sets: SETS, registries: REGISTRIES })!;
    expect(r.registries).toHaveLength(1);
    expect(r.registries[0].title).toBe("Anna's wishlist");
    expect(r.registries[0].hits).toEqual([
      {
        registryId: 'tok1',
        title: "Anna's wishlist",
        setId: 'id-31393',
        setNumber: '31393',
        name: 'Forest Animals: Gray Wolf',
        reservedBy: 'Grandma',
      },
    ]);
  });

  it('reports a registry set nobody reserved, found by number with the suffix', () => {
    const r = searchSets('10333', { sets: SETS, registries: REGISTRIES })!;
    expect(r.registries[0].hits[0].reservedBy).toBeNull();
    expect(searchSets('10333-1', { sets: SETS, registries: REGISTRIES })!.registries).toHaveLength(
      1
    );
  });

  it('leaves out a registry with no match, and works with none given', () => {
    expect(searchSets('lion', { sets: SETS, registries: REGISTRIES })!.registries).toEqual([]);
    expect(searchSets('wolf', { sets: SETS })!.registries).toEqual([]);
  });
});

describe('highlight', () => {
  const joined = (segs: ReturnType<typeof highlight>) =>
    segs.map((s) => (s.on ? `[${s.text}]` : s.text)).join('');

  it('marks the start of each matched word', () => {
    expect(joined(highlight("Lion Knights' Castle", 'kni cas'))).toBe("Lion [Kni]ghts' [Cas]tle");
  });

  it('marks through an accent without shifting', () => {
    expect(joined(highlight('Barad-dûr', 'dur'))).toBe('Barad-[dûr]');
    expect(joined(highlight('Barad-dûr', 'BARAD'))).toBe('[Barad]-dûr');
  });

  it('marks the start of a number, also when the query has the suffix', () => {
    expect(joined(highlight('10305-1', '10305'))).toBe('[10305]-1');
    expect(joined(highlight('10305-1', '#10305-1'))).toBe('[10305]-1');
    expect(joined(highlight('10305', '103'))).toBe('[103]05');
  });

  it('does not mark the middle of a word, and returns the text whole for no terms', () => {
    expect(joined(highlight('Forest Animals', 'rest'))).toBe('Forest Animals');
    expect(highlight('Forest Animals', '&&')).toEqual([{ text: 'Forest Animals', on: false }]);
    expect(highlight('', 'x')).toEqual([{ text: '', on: false }]);
  });
});
