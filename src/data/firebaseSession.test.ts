import { describe, expect, it, vi } from 'vitest';
import type { User } from 'firebase/auth';
import { historyCacheKey, priceHistoryCache, type FetchedRows } from '../lib/priceHistoryCache';

const auth = vi.hoisted(() => ({ signOut: vi.fn(async () => {}) }));
vi.mock('../lib/firebase', () => ({
  getDb: () => ({}),
  getFirebaseAuth: () => ({ signOut: auth.signOut }),
  signOutClearingOfflineCopy: (signOut: () => Promise<void>) => signOut(),
}));

const { firebaseSession, toAuthUser } = await import('./firebaseSession');

const user = (providerData: { providerId: string; uid: string }[]) =>
  ({
    uid: 'firebase-uid',
    email: 'someone@example.com',
    displayName: 'Some One',
    providerData,
  }) as unknown as User;

describe('toAuthUser', () => {
  it('is null for no user', () => {
    expect(toAuthUser(null)).toBeNull();
  });

  it('takes googleSub from the Google provider entry', () => {
    expect(
      toAuthUser(
        user([
          { providerId: 'password', uid: 'someone@example.com' },
          { providerId: 'google.com', uid: '1234567890' },
        ])
      )
    ).toEqual({
      uid: 'firebase-uid',
      email: 'someone@example.com',
      displayName: 'Some One',
      googleSub: '1234567890',
    });
  });

  it('has no googleSub without a Google sign-in', () => {
    expect(toAuthUser(user([]))?.googleSub).toBeNull();
  });
});

describe('firebaseSession.signOut', () => {
  it('removes the chart’s price history copy, so the next open reads everything again', async () => {
    const rows = [
      { id: 'a', date: '2026-12-01', exchangeRate: 400, createdAt: '2026-12-01T04:00:00.000Z' },
    ];
    const served = (): FetchedRows => ({ rows, settled: rows, fromServer: true });
    const fetch = { all: vi.fn(async () => served()), since: vi.fn(async () => served()) };
    const key = historyCacheKey('uid-1', 'set-1');

    await priceHistoryCache.read(key, fetch);
    await priceHistoryCache.read(key, fetch);
    expect(fetch.all).toHaveBeenCalledTimes(1);
    expect(fetch.since).toHaveBeenCalledTimes(1);

    await firebaseSession.signOut();
    expect(auth.signOut).toHaveBeenCalled();

    await priceHistoryCache.read(key, fetch);
    expect(fetch.all).toHaveBeenCalledTimes(2);
    expect(fetch.since).toHaveBeenCalledTimes(1);
  });
});
