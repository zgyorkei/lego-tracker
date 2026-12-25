import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SET_UPDATABLE_FIELDS } from '../../lib/data/setFields';
import { checkOp } from '../../lib/data/ops';
import type { LegoSet, Priority } from '../types';
import { compareSets } from './sortSets';
import { PRIORITIES, PRIORITY_ACTIVE_CLASS, priorityClass, priorityUpdate } from './priority';

describe('PRIORITIES and the colours', () => {
  it('are low, medium and high, in the add form order', () => {
    expect(PRIORITIES).toEqual(['low', 'medium', 'high']);
  });

  it('colour each priority as the card badge always did', () => {
    expect(PRIORITY_ACTIVE_CLASS.high).toBe('bg-red-500 text-white');
    expect(PRIORITY_ACTIVE_CLASS.medium).toBe('bg-orange-400 text-white');
    expect(PRIORITY_ACTIVE_CLASS.low).toBe('bg-gray-400 text-white');
  });

  it('give a set with no priority the low colours', () => {
    expect(priorityClass(undefined)).toBe(PRIORITY_ACTIVE_CLASS.low);
    expect(priorityClass('high')).toBe(PRIORITY_ACTIVE_CLASS.high);
    expect(priorityClass('medium')).toBe(PRIORITY_ACTIVE_CLASS.medium);
    expect(priorityClass('low')).toBe(PRIORITY_ACTIVE_CLASS.low);
  });
});

describe('priorityUpdate', () => {
  it('is the one-field update of the new priority', () => {
    expect(priorityUpdate({ priority: 'low' }, 'high')).toEqual({ priority: 'high' });
    expect(priorityUpdate({ priority: 'high' }, 'medium')).toEqual({ priority: 'medium' });
  });

  it('is nothing to save when the set already has that priority', () => {
    expect(priorityUpdate({ priority: 'medium' }, 'medium')).toBeNull();
  });

  it('saves the choice for an old set doc that has no priority', () => {
    expect(priorityUpdate({} as Pick<LegoSet, 'priority'>, 'medium')).toEqual({
      priority: 'medium',
    });
  });

  it('refuses a value that is not a priority', () => {
    expect(priorityUpdate({ priority: 'low' }, 'urgent' as Priority)).toBeNull();
  });
});

describe('saving a priority takes the path of the other editable fields', () => {
  it('priority is an updatable set field, which the sets update rule lists too', () => {
    expect(SET_UPDATABLE_FIELDS).toContain('priority');
    const rules = readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8');
    const hasOnly = rules.match(/affectedKeys\(\)\.hasOnly\(\[([^\]]*)\]\)/g) ?? [];
    expect(hasOnly.some((line) => line.includes("'priority'"))).toBe(true);
  });

  it('the update is accepted by the Drive batch check, which mirrors the rules', () => {
    const update = priorityUpdate({ priority: 'low' }, 'high');
    const checked = checkOp({ type: 'update', id: 'A'.repeat(20), fields: update });
    expect('op' in checked).toBe(true);
    expect('reason' in checked).toBe(false);
  });
});

describe('the priority order follows a change at once', () => {
  const set = (id: string, priority: Priority, addedAt: number): LegoSet =>
    ({ id, setNumber: id, name: id, status: 'planned', priority, addedAt }) as unknown as LegoSet;

  const order = (sets: LegoSet[], sortBy: string) =>
    [...sets].sort(compareSets(sortBy)).map((s) => s.id);

  it('moves a set to the top of High to Low once it is raised, and back when it is lowered', () => {
    let sets = [set('10001', 'high', 3), set('10002', 'medium', 2), set('10003', 'low', 1)];
    expect(order(sets, 'priority-desc')).toEqual(['10001', '10002', '10003']);

    // the card saves { priority: 'high' } for 10003 and the list reads the new set
    const raise = priorityUpdate(sets[2], 'high');
    sets = sets.map((s) => (s.id === '10003' ? { ...s, ...raise } : s));
    expect(sets[2].priority).toBe('high');
    // ties break newest first
    expect(order(sets, 'priority-desc')).toEqual(['10001', '10003', '10002']);
    expect(order(sets, 'priority-asc')).toEqual(['10002', '10001', '10003']);

    const lower = priorityUpdate(sets[0], 'low');
    sets = sets.map((s) => (s.id === '10001' ? { ...s, ...lower } : s));
    expect(order(sets, 'priority-desc')).toEqual(['10003', '10002', '10001']);
  });
});
