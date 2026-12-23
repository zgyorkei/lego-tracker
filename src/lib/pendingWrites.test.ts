import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PENDING_WRITES_NOTICE_MS, pendingWritesMessage, settleOrPending } from './pendingWrites';

describe('settleOrPending (LT.FIRESTORE-QUOTA.FIX-8)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('waits about 20 seconds before it says the writes are pending', () => {
    expect(PENDING_WRITES_NOTICE_MS).toBe(20_000);
  });

  it('gives the settled results when the writes answer in time', async () => {
    const writes = Promise.allSettled([Promise.resolve(1), Promise.reject(new Error('no'))]);
    const out = await settleOrPending(writes);
    expect(out).not.toBe('pending');
    expect((out as PromiseSettledResult<number>[]).map((r) => r.status)).toEqual([
      'fulfilled',
      'rejected',
    ]);
  });

  it('says pending when a write is still unanswered after the wait, and the write goes on', async () => {
    let answer!: (n: number) => void;
    const slow = new Promise<number>((resolve) => {
      answer = resolve;
    });
    const writes = Promise.allSettled([slow]);
    const result = settleOrPending(writes);
    await vi.advanceTimersByTimeAsync(PENDING_WRITES_NOTICE_MS - 1);
    let settled = false;
    void result.then(() => (settled = true));
    await Promise.resolve();
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await result).toBe('pending');

    // Not lost: the writes settle later and can still be read.
    answer(7);
    expect(await writes).toEqual([{ status: 'fulfilled', value: 7 }]);
  });

  it('takes the wait from the caller', async () => {
    const never = new Promise<PromiseSettledResult<number>[]>(() => {});
    const result = settleOrPending(never, 500);
    await vi.advanceTimersByTimeAsync(500);
    expect(await result).toBe('pending');
  });

  it('leaves no timer behind when the writes are quick', async () => {
    await settleOrPending(Promise.allSettled([Promise.resolve(1)]));
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('pendingWritesMessage', () => {
  const now = new Date('2026-12-01T20:00:00Z');

  it('says the prices are saved here and sent when Firebase answers, naming the reset without claiming it is the cause', () => {
    const text = pendingWritesMessage(now, 'en-GB', 'Europe/Budapest');
    expect(text).toContain('Firebase has not confirmed the new prices yet');
    expect(text).toContain('saved on this device');
    expect(text).toContain('sent when Firebase answers');
    expect(text).toContain('if its free daily quota is used up');
  });

  it('names the time of the next reset on the reader’s clock, with the weekday when it is not today', () => {
    // 20:00 UTC on Tuesday 1 December: the reset (08:02 UTC) is on Wednesday morning, 09:02 in Budapest.
    expect(pendingWritesMessage(now, 'en-GB', 'Europe/Budapest')).toContain('about Wed 09:02');
    // At 03:00 UTC the same reset is the same morning.
    expect(
      pendingWritesMessage(new Date('2026-12-01T03:00:00Z'), 'en-GB', 'Europe/Budapest')
    ).toContain('about 09:02.');
  });
});
