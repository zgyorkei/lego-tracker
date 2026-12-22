import { afterEach, describe, expect, it, vi } from 'vitest';
import { historyCacheKey, priceHistoryCache, type FetchedRows } from '../lib/priceHistoryCache';

vi.mock('../lib/googleConfig', () => ({ googleClientId: '1-abc.apps.googleusercontent.com' }));

const { googleWebSession } = await import('./googleWebSession');

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('googleWebSession.signOut', () => {
  it('removes the chart’s price history copy, so the next open reads everything again', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const logout = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', logout);

    const rows = [
      { id: 'a', date: '2026-12-01', exchangeRate: 400, createdAt: '2026-12-01T04:00:00.000Z' },
    ];
    const served = (): FetchedRows => ({ rows, settled: rows, fromServer: true });
    const fetch = { all: vi.fn(async () => served()), since: vi.fn(async () => served()) };
    const key = historyCacheKey('sub-1', 'set-1');

    await priceHistoryCache.read(key, fetch);
    await priceHistoryCache.read(key, fetch);
    expect(fetch.since).toHaveBeenCalledTimes(1);

    await googleWebSession.signOut();
    expect(logout).toHaveBeenCalledWith(
      '/api/session/logout',
      expect.objectContaining({ method: 'POST' })
    );

    await priceHistoryCache.read(key, fetch);
    expect(fetch.all).toHaveBeenCalledTimes(2);
    expect(fetch.since).toHaveBeenCalledTimes(1);
  });
});
