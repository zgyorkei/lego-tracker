import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createQuotaWatch, QUOTA_QUIET_MS } from './quotaWatch';

describe('the page’s watch on the quota notice (LT.FIRESTORE-QUOTA.FIX-8)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('holds the notice for longer than the SDK’s longest retry interval', () => {
    // The SDK's longest backoff is a minute (plus jitter); the quiet time must clear that with room.
    expect(QUOTA_QUIET_MS).toBeGreaterThan(2 * 60_000);
  });

  it('says it is out at every report, and quiet only after a long stretch with none', () => {
    const onOut = vi.fn();
    const onQuiet = vi.fn();
    const watch = createQuotaWatch({ onOut, onQuiet });

    watch.report('first');
    expect(onOut).toHaveBeenLastCalledWith('first');
    vi.advanceTimersByTime(QUOTA_QUIET_MS - 1);
    expect(onQuiet).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onQuiet).toHaveBeenCalledTimes(1);
    // Once, not again and again.
    vi.advanceTimersByTime(QUOTA_QUIET_MS * 3);
    expect(onQuiet).toHaveBeenCalledTimes(1);
  });

  it('starts the quiet time again with each report, as the SDK reports once a minute while it is out', () => {
    const onOut = vi.fn();
    const onQuiet = vi.fn();
    const watch = createQuotaWatch({ onOut, onQuiet });
    for (let i = 0; i < 10; i++) {
      watch.report(`retry ${i}`);
      vi.advanceTimersByTime(60_000);
    }
    expect(onOut).toHaveBeenCalledTimes(10);
    expect(onQuiet).not.toHaveBeenCalled();
    // The reports stop: Firestore answers again.
    vi.advanceTimersByTime(QUOTA_QUIET_MS);
    expect(onQuiet).toHaveBeenCalledTimes(1);
  });

  it('is out again after being quiet', () => {
    const onOut = vi.fn();
    const onQuiet = vi.fn();
    const watch = createQuotaWatch({ onOut, onQuiet });
    watch.report('a');
    vi.advanceTimersByTime(QUOTA_QUIET_MS);
    watch.report('b');
    expect(onOut).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(QUOTA_QUIET_MS);
    expect(onQuiet).toHaveBeenCalledTimes(2);
  });

  it('takes the quiet time from the caller', () => {
    const onQuiet = vi.fn();
    const watch = createQuotaWatch({ onOut: vi.fn(), onQuiet, quietMs: 1000 });
    watch.report('a');
    vi.advanceTimersByTime(999);
    expect(onQuiet).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onQuiet).toHaveBeenCalledTimes(1);
  });

  it('says nothing more after stop', () => {
    const onQuiet = vi.fn();
    const watch = createQuotaWatch({ onOut: vi.fn(), onQuiet });
    watch.report('a');
    watch.stop();
    vi.advanceTimersByTime(QUOTA_QUIET_MS * 2);
    expect(onQuiet).not.toHaveBeenCalled();
  });
});
