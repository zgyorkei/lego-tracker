import { describe, expect, it } from 'vitest';
import { filterSetsByStatus, STATUS_FILTERS } from './statusFilter';

const sets = [
  { id: 'a', status: 'planned' as const },
  { id: 'b', status: 'ordered' as const },
  { id: 'c', status: 'planned' as const },
];

describe('STATUS_FILTERS', () => {
  it('lists All, Planned and Purchased, in that order', () => {
    expect(STATUS_FILTERS.map((o) => [o.id, o.label])).toEqual([
      ['all', 'All'],
      ['planned', 'Planned'],
      ['ordered', 'Purchased'],
    ]);
  });
});

describe('filterSetsByStatus', () => {
  it('shows every set for All, in the given order, as a copy', () => {
    const shown = filterSetsByStatus(sets, 'all');
    expect(shown.map((s) => s.id)).toEqual(['a', 'b', 'c']);
    expect(shown).not.toBe(sets);
  });

  it('keeps only the sets with the chosen status', () => {
    expect(filterSetsByStatus(sets, 'planned').map((s) => s.id)).toEqual(['a', 'c']);
    expect(filterSetsByStatus(sets, 'ordered').map((s) => s.id)).toEqual(['b']);
  });

  it('shows nothing for a status no set has', () => {
    expect(filterSetsByStatus([sets[0]], 'ordered')).toEqual([]);
  });
});
