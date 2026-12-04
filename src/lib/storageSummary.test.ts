import { describe, expect, it } from 'vitest';
import {
  newestPriceRefresh,
  shortWhen,
  storageLine,
  type StorageLineInput,
} from './storageSummary';

const at = (y: number, m: number, d: number, h: number, min: number) =>
  new Date(y, m - 1, d, h, min).getTime();

const sets = [
  { lastPricesRefreshTime: at(2026, 11, 30, 4, 1) },
  { lastPricesRefreshTime: at(2026, 12, 1, 4, 2) },
  {},
];

const line = (o: Partial<StorageLineInput> = {}) =>
  storageLine({
    signedIn: true,
    loading: false,
    source: 'firestore',
    problem: false,
    online: true,
    sets,
    ...o,
  });

describe('storageSummary', () => {
  it('finds the newest price refresh, or none', () => {
    expect(newestPriceRefresh(sets)).toBe(at(2026, 12, 1, 4, 2));
    expect(newestPriceRefresh([{}, { lastPricesRefreshTime: Number.NaN }])).toBeNull();
    expect(newestPriceRefresh([])).toBeNull();
  });

  it('words a time short, in local time', () => {
    expect(shortWhen(at(2026, 12, 1, 4, 2))).toBe('1 Dec, 04:02');
    expect(shortWhen(at(2026, 1, 15, 23, 59))).toBe('15 Jan, 23:59');
  });

  it('says where the sets are and when prices were last refreshed', () => {
    expect(line()).toBe('3 sets in Firebase, prices 1 Dec, 04:02');
    expect(line({ source: 'drive' })).toBe('3 sets via your desktop, prices 1 Dec, 04:02');
    expect(line({ source: 'local' })).toBe('3 sets on this PC, prices 1 Dec, 04:02');
    expect(line({ sets: [{}] })).toBe('1 set in Firebase, no prices yet');
    expect(line({ sets: [] })).toBe('0 sets in Firebase');
  });

  it('says so when offline, loading, signed out or when Firebase failed', () => {
    expect(line({ online: false })).toBe('offline, 3 sets, prices 1 Dec, 04:02');
    expect(line({ loading: true })).toBe('loading your sets');
    expect(line({ loading: true, online: false })).toBe('offline');
    expect(line({ signedIn: false })).toBe('not signed in');
    expect(line({ problem: true })).toBe('Firebase has a problem');
    // the desktop's copy standing in for a failed Firebase is no problem of its own
    expect(line({ problem: true, source: 'drive' })).toBe(
      '3 sets via your desktop, prices 1 Dec, 04:02'
    );
  });

  it("fits the tray's tooltip with the app's name in front", () => {
    const longest = `Brick Tracker: ${line({ source: 'drive', sets: Array(999).fill(sets[1]) })}`;
    expect(longest.length).toBeLessThanOrEqual(63);
  });
});
