import { describe, it, expect } from 'vitest';
import {
  EMPTY_WATCH,
  addDealNotices,
  dealInboxKey,
  dealSince,
  dealWatchKey,
  markDealRead,
  markDealsRead,
  sanitizeDealInbox,
  sanitizeWatch,
  stepDealWatch,
  unreadDeals,
  type DealNotice,
} from './dealWatch';

const T1 = '2026-12-24T08:00:00.000Z';
const T2 = '2026-12-25T08:00:00.000Z';
const T3 = '2026-12-26T08:00:00.000Z';

describe('stepDealWatch', () => {
  it("announces nothing on the device's first look, but notes when each deal began", () => {
    const { state, crossed } = stepDealWatch(
      EMPTY_WATCH,
      [
        { id: 'a', deal: true, threshold: 20 },
        { id: 'b', deal: false, threshold: 20 },
      ],
      T1
    );
    expect(crossed).toEqual([]);
    expect(state.seeded).toBe(true);
    expect(dealSince(state)).toEqual({ a: T1 });
  });

  it('announces a set whose price crossed its percentage, once', () => {
    const first = stepDealWatch(EMPTY_WATCH, [{ id: 'b', deal: false, threshold: 20 }], T1).state;
    const second = stepDealWatch(first, [{ id: 'b', deal: true, threshold: 20 }], T2);
    expect(second.crossed).toEqual(['b']);
    expect(dealSince(second.state)).toEqual({ b: T2 });
    const third = stepDealWatch(second.state, [{ id: 'b', deal: true, threshold: 20 }], T3);
    expect(third.crossed).toEqual([]);
    // Nothing changed: the same object, so nothing is written to storage.
    expect(third.state).toBe(second.state);
  });

  it('stays silent when the user moved the percentage (he sees that happen)', () => {
    const first = stepDealWatch(EMPTY_WATCH, [{ id: 'b', deal: false, threshold: 20 }], T1).state;
    const lowered = stepDealWatch(first, [{ id: 'b', deal: true, threshold: 15 }], T2);
    expect(lowered.crossed).toEqual([]);
    expect(dealSince(lowered.state)).toEqual({ b: T2 });
  });

  it('counts a new crossing after the set dropped out', () => {
    let state = stepDealWatch(EMPTY_WATCH, [{ id: 'a', deal: true, threshold: 20 }], T1).state;
    state = stepDealWatch(state, [{ id: 'a', deal: false, threshold: 20 }], T2).state;
    expect(dealSince(state)).toEqual({});
    const again = stepDealWatch(state, [{ id: 'a', deal: true, threshold: 20 }], T3);
    expect(again.crossed).toEqual(['a']);
    expect(dealSince(again.state)).toEqual({ a: T3 });
  });

  it('announces a set added as a deal after the first look', () => {
    const first = stepDealWatch(EMPTY_WATCH, [], T1).state;
    expect(stepDealWatch(first, [{ id: 'new', deal: true, threshold: 20 }], T2).crossed).toEqual([
      'new',
    ]);
  });

  it('forgets sets that are not planned any more', () => {
    const first = stepDealWatch(EMPTY_WATCH, [{ id: 'a', deal: true, threshold: 20 }], T1).state;
    const next = stepDealWatch(first, [], T2).state;
    expect(next).not.toBe(first);
    expect(next.sets).toEqual({});
  });
});

describe('the stored copies', () => {
  it('are kept per account', () => {
    expect(dealWatchKey('u1')).not.toBe(dealWatchKey('u2'));
    expect(dealInboxKey('u1')).not.toBe(dealWatchKey('u1'));
  });

  it('drop anything malformed', () => {
    expect(sanitizeWatch(null)).toEqual(EMPTY_WATCH);
    expect(
      sanitizeWatch({
        seeded: true,
        sets: { a: { deal: true, threshold: 20, since: T1 }, b: { deal: 'yes' }, c: 5 },
      })
    ).toEqual({ seeded: true, sets: { a: { deal: true, threshold: 20, since: T1 } } });
    const good = { setId: 'a', setNumber: '1', name: 'A', discount: 22, at: T1, read: false };
    expect(sanitizeDealInbox('x')).toEqual([]);
    expect(sanitizeDealInbox([good, { ...good, name: 'again' }, { setId: 'b' }])).toEqual([good]);
  });
});

describe('the bell entries', () => {
  const notice = (setId: string, read = false): DealNotice => ({
    setId,
    setNumber: setId,
    name: `Set ${setId}`,
    discount: 25,
    at: T1,
    read,
  });

  it('put a crossing first and unread, replacing the same set', () => {
    const inbox = [notice('a', true), notice('b', true)];
    const next = addDealNotices(inbox, [
      { setId: 'b', setNumber: 'b', name: 'Set b', discount: 30, at: T2 },
    ]);
    expect(next.map((n) => [n.setId, n.read])).toEqual([
      ['b', false],
      ['a', true],
    ]);
    expect(unreadDeals(next)).toBe(1);
    expect(addDealNotices(inbox, [])).toBe(inbox);
  });

  it('keep at most 30, dropping read ones first', () => {
    const inbox = Array.from({ length: 30 }, (_, i) => notice(`s${i}`, i === 3));
    const next = addDealNotices(inbox, [
      { setId: 'new', setNumber: 'new', name: 'New', discount: 21, at: T2 },
    ]);
    expect(next).toHaveLength(30);
    expect(next.some((n) => n.setId === 's3')).toBe(false);
  });

  it('are marked read one by one or all at once', () => {
    const inbox = [notice('a'), notice('b')];
    const one = markDealRead(inbox, 'a');
    expect(unreadDeals(one)).toBe(1);
    expect(markDealRead(one, 'a')).toBe(one);
    const all = markDealsRead(inbox);
    expect(unreadDeals(all)).toBe(0);
    expect(markDealsRead(all)).toBe(all);
  });
});
