import { describe, expect, it, vi } from 'vitest';
import { offlineCacheFor, signOutAndClearOfflineCopy, type OfflineCopyApi } from './offlineCopy';

const DB = { name: 'db' };

/** A fake SDK that records the order of calls. */
function fakeApi(over: Partial<OfflineCopyApi<typeof DB>> = {}) {
  const calls: string[] = [];
  const api: OfflineCopyApi<typeof DB> = {
    waitForPendingWrites: vi.fn(async () => void calls.push('wait')),
    terminate: vi.fn(async () => void calls.push('terminate')),
    clearIndexedDbPersistence: vi.fn(async () => void calls.push('clear')),
    ...over,
  };
  const signOut = vi.fn(async () => void calls.push('signOut'));
  return { api, calls, signOut };
}

describe('offlineCacheFor', () => {
  it('keeps the website and phone copy on disk and the desktop page in memory', () => {
    expect(offlineCacheFor(false)).toBe('persistent');
    expect(offlineCacheFor(true)).toBe('memory');
  });
});

describe('signOutAndClearOfflineCopy', () => {
  it('waits for sent edits, signs out, then shuts Firestore and clears the copy', async () => {
    const { api, calls, signOut } = fakeApi();
    const onTerminated = vi.fn();
    await expect(signOutAndClearOfflineCopy(api, DB, signOut, { onTerminated })).resolves.toBe(
      'cleared'
    );
    expect(calls).toEqual(['wait', 'signOut', 'terminate', 'clear']);
    expect(api.clearIndexedDbPersistence).toHaveBeenCalledWith(DB);
    expect(onTerminated).toHaveBeenCalledTimes(1);
  });

  it('keeps the copy while edits are unsent, so none is lost, and still signs out', async () => {
    vi.useFakeTimers();
    try {
      const { api, signOut } = fakeApi({ waitForPendingWrites: () => new Promise(() => {}) });
      const done = signOutAndClearOfflineCopy(api, DB, signOut, { waitMs: 3000 });
      await vi.advanceTimersByTimeAsync(3000);
      await expect(done).resolves.toBe('kept-unsent');
      expect(signOut).toHaveBeenCalledTimes(1);
      expect(api.terminate).not.toHaveBeenCalled();
      expect(api.clearIndexedDbPersistence).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the copy when Firestore cannot say the edits were sent', async () => {
    const { api, signOut } = fakeApi({
      waitForPendingWrites: () => Promise.reject(new Error('terminated')),
    });
    await expect(signOutAndClearOfflineCopy(api, DB, signOut)).resolves.toBe('kept-unsent');
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(api.clearIndexedDbPersistence).not.toHaveBeenCalled();
  });

  it('reports a copy another tab holds open, and still lets the caller open a fresh instance', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { api, signOut } = fakeApi({
      clearIndexedDbPersistence: () =>
        Promise.reject(Object.assign(new Error('in use'), { code: 'failed-precondition' })),
    });
    const onTerminated = vi.fn();
    await expect(signOutAndClearOfflineCopy(api, DB, signOut, { onTerminated })).resolves.toBe(
      'clear-failed'
    );
    expect(onTerminated).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it('does not sign out silently when sign-out itself fails', async () => {
    const { api } = fakeApi();
    const signOut = vi.fn(() => Promise.reject(new Error('network')));
    await expect(signOutAndClearOfflineCopy(api, DB, signOut)).rejects.toThrow('network');
    expect(api.terminate).not.toHaveBeenCalled();
  });
});
