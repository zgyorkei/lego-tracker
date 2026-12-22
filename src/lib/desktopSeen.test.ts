import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SEEN_REFRESH_MS,
  SEEN_REUSE_MS,
  SEEN_VISIBLE_GAP_MS,
  startDesktopSeenReader,
  type PageVisibility,
} from './desktopSeen';

// LT.FIRESTORE-QUOTA.FIX-3: the desktop's heartbeat is read on demand, not watched. Time is fake, so the
// "at most every 5 minutes" and "none while hidden" claims are counted over hours.

const MIN = 60_000;

/** A page whose visibility the spec flips. */
function fakePage(initial: boolean) {
  let shown = initial;
  const listeners = new Set<(visible: boolean) => void>();
  const page: PageVisibility = {
    visible: () => shown,
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return {
    page,
    listeners,
    set(visible: boolean) {
      shown = visible;
      [...listeners].forEach((l) => l(visible));
    },
  };
}

/** A heartbeat read that answers `seen` (changeable) and counts its calls. */
function fakeRead() {
  const state = { seen: '2026-12-22T10:00:00.000Z' as string | null };
  const read = vi.fn(async () => state.seen);
  return { state, read };
}

describe('the desktop heartbeat, read on demand', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-22T10:00:00.000Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('reads once when the page starts visible and reports the value', async () => {
    const { read } = fakeRead();
    const onSeen = vi.fn();
    const reader = startDesktopSeenReader({ read, onSeen, page: fakePage(true).page });
    await vi.advanceTimersByTimeAsync(0);

    expect(read).toHaveBeenCalledTimes(1);
    expect(onSeen).toHaveBeenCalledWith('2026-12-22T10:00:00.000Z');
    reader.stop();
  });

  it('reads no more than once every 5 minutes while the page stays visible', async () => {
    const { read } = fakeRead();
    const reader = startDesktopSeenReader({ read, onSeen: vi.fn(), page: fakePage(true).page });

    await vi.advanceTimersByTimeAsync(SEEN_REFRESH_MS - 1000);
    expect(read).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(read).toHaveBeenCalledTimes(2);

    // An hour in all: the first read and one every 5 minutes after it (13), not one a heartbeat (30).
    await vi.advanceTimersByTimeAsync(55 * MIN);
    expect(read).toHaveBeenCalledTimes(13);
    reader.stop();
  });

  it('reads nothing while the page is hidden, however long it stays so', async () => {
    const { read } = fakeRead();
    const reader = startDesktopSeenReader({ read, onSeen: vi.fn(), page: fakePage(false).page });

    await vi.advanceTimersByTimeAsync(2 * 60 * MIN);
    expect(read).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    reader.stop();
  });

  it('reads once when a hidden page becomes visible, then keeps to 5 minutes', async () => {
    const { read } = fakeRead();
    const p = fakePage(false);
    const reader = startDesktopSeenReader({ read, onSeen: vi.fn(), page: p.page });
    await vi.advanceTimersByTimeAsync(30 * MIN);

    p.set(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(read).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(SEEN_REFRESH_MS - 1000);
    expect(read).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(read).toHaveBeenCalledTimes(2);
    reader.stop();
  });

  it('stops reading when the page is hidden again, and reads once on return', async () => {
    const { read } = fakeRead();
    const p = fakePage(true);
    const reader = startDesktopSeenReader({ read, onSeen: vi.fn(), page: p.page });
    await vi.advanceTimersByTimeAsync(0);
    expect(read).toHaveBeenCalledTimes(1);

    p.set(false);
    await vi.advanceTimersByTimeAsync(60 * MIN);
    expect(read).toHaveBeenCalledTimes(1);

    p.set(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(read).toHaveBeenCalledTimes(2);
    reader.stop();
  });

  it('does not read again for a page flipped hidden and visible within a minute', async () => {
    const { read } = fakeRead();
    const p = fakePage(true);
    const reader = startDesktopSeenReader({ read, onSeen: vi.fn(), page: p.page });
    await vi.advanceTimersByTimeAsync(0);

    for (let i = 0; i < 10; i++) {
      p.set(false);
      p.set(true);
    }
    await vi.advanceTimersByTimeAsync(SEEN_VISIBLE_GAP_MS - 1000);
    p.set(false);
    p.set(true);
    expect(read).toHaveBeenCalledTimes(1);

    // The flipping did not move the 5-minute clock: the timed read still falls 5 minutes after the first.
    await vi.advanceTimersByTimeAsync(SEEN_REFRESH_MS - SEEN_VISIBLE_GAP_MS + 1000);
    expect(read).toHaveBeenCalledTimes(2);
    reader.stop();
  });

  it('reads once more right before a hand-off, whatever the 5-minute clock says', async () => {
    const { read, state } = fakeRead();
    const onSeen = vi.fn();
    const reader = startDesktopSeenReader({ read, onSeen, page: fakePage(true).page });
    await vi.advanceTimersByTimeAsync(0);
    expect(read).toHaveBeenCalledTimes(1);

    state.seen = '2026-12-22T10:01:30.000Z';
    await vi.advanceTimersByTimeAsync(90_000);
    await expect(reader.readNow()).resolves.toBe('2026-12-22T10:01:30.000Z');

    expect(read).toHaveBeenCalledTimes(2);
    expect(onSeen).toHaveBeenLastCalledWith('2026-12-22T10:01:30.000Z');
    reader.stop();
  });

  it('counts the hand-off read in the 5-minute clock', async () => {
    const { read } = fakeRead();
    const reader = startDesktopSeenReader({ read, onSeen: vi.fn(), page: fakePage(true).page });
    await vi.advanceTimersByTimeAsync(4 * MIN);
    await reader.readNow();
    expect(read).toHaveBeenCalledTimes(2);

    // The timed read that would have fallen at 5 minutes waits until 5 minutes after the hand-off read.
    await vi.advanceTimersByTimeAsync(2 * MIN);
    expect(read).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(3 * MIN);
    expect(read).toHaveBeenCalledTimes(3);
    reader.stop();
  });

  it('answers a hand-off right after a read from that read, and shares a read in flight', async () => {
    const { read } = fakeRead();
    const reader = startDesktopSeenReader({ read, onSeen: vi.fn(), page: fakePage(true).page });
    // Still in flight: the hand-off waits for the same read.
    const during = reader.readNow();
    await vi.advanceTimersByTimeAsync(0);
    await during;
    expect(read).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(SEEN_REUSE_MS - 1000);
    await reader.readNow();
    await reader.readNow();
    expect(read).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1000);
    await reader.readNow();
    expect(read).toHaveBeenCalledTimes(2);
    reader.stop();
  });

  it('reads once per hand-off even when the page is hidden (a click is a visit)', async () => {
    const { read } = fakeRead();
    const reader = startDesktopSeenReader({ read, onSeen: vi.fn(), page: fakePage(false).page });

    await reader.readNow();
    expect(read).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60 * MIN);
    expect(read).toHaveBeenCalledTimes(1);
    reader.stop();
  });

  it('reads a failing read, or a missing heartbeat, as no desktop', async () => {
    const read = vi.fn<() => Promise<string | null>>().mockRejectedValueOnce(new Error('offline'));
    const onSeen = vi.fn();
    const reader = startDesktopSeenReader({ read, onSeen, page: fakePage(true).page });
    await vi.advanceTimersByTimeAsync(0);
    expect(onSeen).toHaveBeenLastCalledWith(null);

    read.mockResolvedValueOnce(null);
    await vi.advanceTimersByTimeAsync(SEEN_REUSE_MS);
    await expect(reader.readNow()).resolves.toBeNull();
    expect(read).toHaveBeenCalledTimes(2);
    reader.stop();
  });

  it('subscribes to nothing but the page visibility, and lets go of it on stop', async () => {
    const { read } = fakeRead();
    const p = fakePage(true);
    const reader = startDesktopSeenReader({ read, onSeen: vi.fn(), page: p.page });
    await vi.advanceTimersByTimeAsync(10 * MIN);
    // The only thing it subscribes to is the page's own visibility, and it lets go of it.
    expect(p.listeners.size).toBe(1);
    reader.stop();
    expect(p.listeners.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('reports nothing and reads no more after stop, even for a read still in flight', async () => {
    let answer!: (seen: string | null) => void;
    const read = vi.fn(() => new Promise<string | null>((resolve) => (answer = resolve)));
    const onSeen = vi.fn();
    const reader = startDesktopSeenReader({ read, onSeen, page: fakePage(true).page });
    reader.stop();
    answer('2026-12-22T10:00:00.000Z');
    await vi.advanceTimersByTimeAsync(60 * MIN);

    expect(onSeen).not.toHaveBeenCalled();
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('counts a page it cannot see (no document) as visible', async () => {
    const { read } = fakeRead();
    const reader = startDesktopSeenReader({ read, onSeen: vi.fn(), page: null });
    await vi.advanceTimersByTimeAsync(SEEN_REFRESH_MS);
    expect(read).toHaveBeenCalledTimes(2);
    reader.stop();
  });
});
