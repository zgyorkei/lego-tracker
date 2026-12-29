import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SAVE_DEBOUNCE_MS,
  createThresholdSaver,
  type PageEvents,
  type UnsavedStore,
} from './thresholdSaver';

// LT.DEAL-SAVE-PHONE: the account-wide deal percentage must reach the account even when the
// page is hidden or left inside the debounce pause, and a refused save must be reported.

function fakeStore(initial: number | null = null): UnsavedStore & { value: number | null } {
  const store = {
    value: initial,
    read: () => store.value,
    write: (v: number | null) => {
      store.value = v;
    },
  };
  return store;
}

function fakePage(): PageEvents & { hide(): void; listeners: number } {
  const listeners = new Set<() => void>();
  return {
    onHide(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    hide: () => [...listeners].forEach((l) => l()),
    get listeners() {
      return listeners.size;
    },
  };
}

/** A save whose result the test settles by hand. */
function deferredSave() {
  const calls: Array<{ value: number; resolve: () => void; reject: (e: unknown) => void }> = [];
  const save = vi.fn(
    (value: number) =>
      new Promise<void>((resolve, reject) => {
        calls.push({ value, resolve, reject });
      })
  );
  return { save, calls };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('createThresholdSaver', () => {
  it('writes once for a burst of changes, after the pause, with the last value', async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    const saver = createThresholdSaver({ save, store: fakeStore(), onError: vi.fn() });
    saver.queue(21);
    saver.queue(22);
    saver.queue(23);
    expect(save).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith(23);
    await vi.advanceTimersByTimeAsync(5000);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('saves at once when it is disposed inside the pause (the page is left)', async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    const saver = createThresholdSaver({ save, store: fakeStore(), onError: vi.fn() });
    saver.queue(35);
    saver.dispose();
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith(35);
    await vi.advanceTimersByTimeAsync(5000);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('saves at once when the page is hidden inside the pause, and only once', async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    const page = fakePage();
    const saver = createThresholdSaver({ save, store: fakeStore(), onError: vi.fn(), page });
    saver.queue(35);
    page.hide();
    expect(save).toHaveBeenCalledWith(35);
    page.hide();
    await vi.advanceTimersByTimeAsync(5000);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('a hidden page with nothing changed writes nothing', () => {
    const save = vi.fn().mockResolvedValue(undefined);
    const page = fakePage();
    createThresholdSaver({ save, store: fakeStore(), onError: vi.fn(), page });
    page.hide();
    expect(save).not.toHaveBeenCalled();
  });

  it('stops listening to the page once disposed', () => {
    const page = fakePage();
    const saver = createThresholdSaver({
      save: vi.fn().mockResolvedValue(undefined),
      store: fakeStore(),
      onError: vi.fn(),
      page,
    });
    expect(page.listeners).toBe(1);
    saver.dispose();
    expect(page.listeners).toBe(0);
  });

  it('remembers the value on the device until the account confirms it', async () => {
    const { save, calls } = deferredSave();
    const store = fakeStore();
    const onError = vi.fn();
    const saver = createThresholdSaver({ save, store, onError });
    saver.queue(40);
    expect(store.value).toBe(40);
    expect(saver.dirty()).toBe(true);
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS);
    expect(store.value).toBe(40);
    expect(saver.dirty()).toBe(true);
    calls[0].resolve();
    await saver.flush();
    expect(store.value).toBeNull();
    expect(saver.dirty()).toBe(false);
    expect(onError).toHaveBeenLastCalledWith(null);
  });

  it('reports a refused save, keeps the value and keeps snapshots from replacing it', async () => {
    const refusal = Object.assign(new Error('Missing or insufficient permissions.'), {
      code: 'permission-denied',
    });
    const save = vi.fn().mockRejectedValue(refusal);
    const store = fakeStore();
    const onError = vi.fn();
    const saver = createThresholdSaver({ save, store, onError });
    saver.queue(35);
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(refusal);
    expect(store.value).toBe(35);
    expect(saver.dirty()).toBe(true);
  });

  it('reports a save that throws at once, not only one that rejects', async () => {
    const boom = new Error('offline');
    const save = vi.fn(() => {
      throw boom;
    });
    const onError = vi.fn();
    const saver = createThresholdSaver({ save, store: fakeStore(), onError });
    saver.queue(35);
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS);
    expect(onError).toHaveBeenCalledWith(boom);
  });

  it('a newer change replaces an older save that fails, and its own result is the one reported', async () => {
    const { save, calls } = deferredSave();
    const store = fakeStore();
    const onError = vi.fn();
    const saver = createThresholdSaver({ save, store, onError });
    saver.queue(30);
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS);
    saver.queue(31);
    calls[0].reject(new Error('refused'));
    await vi.advanceTimersByTimeAsync(0);
    expect(onError).not.toHaveBeenCalled();
    expect(store.value).toBe(31);
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS);
    expect(calls.map((c) => c.value)).toEqual([30, 31]);
    calls[1].resolve();
    await saver.flush();
    expect(onError).toHaveBeenLastCalledWith(null);
    expect(store.value).toBeNull();
  });

  it('an older save that succeeds does not clear a newer unconfirmed value', async () => {
    const { save, calls } = deferredSave();
    const store = fakeStore();
    const saver = createThresholdSaver({ save, store, onError: vi.fn() });
    saver.queue(30);
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS);
    saver.queue(31);
    calls[0].resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(store.value).toBe(31);
    expect(saver.dirty()).toBe(true);
  });

  it('resume() sends a value an earlier visit left unconfirmed', async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    const store = fakeStore(33);
    const saver = createThresholdSaver({ save, store, onError: vi.fn() });
    expect(saver.dirty()).toBe(true);
    saver.resume();
    expect(save).toHaveBeenCalledWith(33);
    await saver.flush();
    expect(store.value).toBeNull();
    expect(saver.dirty()).toBe(false);
  });

  it('resume() with nothing left writes nothing, and drops a value the rules would refuse', () => {
    const save = vi.fn().mockResolvedValue(undefined);
    createThresholdSaver({ save, store: fakeStore(), onError: vi.fn() }).resume();
    const stale = fakeStore(250);
    createThresholdSaver({ save, store: stale, onError: vi.fn() }).resume();
    expect(save).not.toHaveBeenCalled();
    expect(stale.value).toBeNull();
  });

  it('does nothing after it is disposed, and reports no late result', async () => {
    const { save, calls } = deferredSave();
    const onError = vi.fn();
    const saver = createThresholdSaver({ save, store: fakeStore(), onError });
    saver.queue(30);
    saver.dispose();
    saver.queue(50);
    saver.resume();
    expect(save).toHaveBeenCalledTimes(1);
    calls[0].reject(new Error('refused'));
    await vi.advanceTimersByTimeAsync(0);
    expect(onError).not.toHaveBeenCalled();
  });
});
