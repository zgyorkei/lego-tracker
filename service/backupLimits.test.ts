// What lt-backup costs Firestore when it fails or has a lot to read
// (LT.FIRESTORE-QUOTA.FIX-4): a failed run is tried again every 3 hours, not
// the kit's 30 minutes, and one run reads at most 3,000 history rows, not the
// kit's 10,000. startBackup hands both to desktop-kit's startServiceBackup; the
// kit is the real one here (the mock only records the options it was given), so
// the retry spacing is checked through its own scheduler on a clock the spec
// sets.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startServiceBackup, type ServiceContext } from 'desktop-kit/service';
import { BACKUP_AT, BACKUP_READ_BUDGET, BACKUP_RETRY_MS, startBackup } from './backupService';

vi.mock('desktop-kit/service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('desktop-kit/service')>();
  return { ...actual, startServiceBackup: vi.fn(actual.startServiceBackup) };
});

const HOUR = 60 * 60 * 1000;

describe('what lt-backup costs Firestore when a run fails or has much to read', () => {
  let dir: string;
  let job: ((signal: AbortSignal) => unknown) | undefined;
  let everyMs: number | undefined;

  const ctx = (): ServiceContext =>
    ({
      name: 'lt-backup',
      app: 'lego-tracker',
      kind: 'local',
      log: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
      signal: new AbortController().signal,
      dataDir: dir,
      every: (ms: number, fn: (signal: AbortSignal) => unknown) => {
        everyMs = ms;
        job = fn;
      },
    }) as unknown as ServiceContext;

  /** The start time of the run the kit last recorded in its status file, or null before any. */
  const lastRunStart = (): string | null => {
    const file = path.join(dir, 'backup-status.json');
    if (!fs.existsSync(file)) return null;
    return (
      (JSON.parse(fs.readFileSync(file, 'utf8')) as { lastRun?: { startedAt?: string } }).lastRun
        ?.startedAt ?? null
    );
  };

  /** What the kit's check at this local time does: true when it started a run (and waits for it). */
  const checkAt = async (hour: number, minute: number): Promise<boolean> => {
    vi.setSystemTime(new Date(2026, 11, 1, hour, minute));
    const before = lastRunStart();
    await job?.(new AbortController().signal);
    return lastRunStart() !== before;
  };

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lt-backup-limits-'));
    job = undefined;
    everyMs = undefined;
    vi.mocked(startServiceBackup).mockClear();
    // Only the clock: file writes and the kit's promises run for real.
    vi.useFakeTimers({ toFake: ['Date'] });
  });

  afterEach(() => {
    vi.useRealTimers();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('names the two limits: 3 hours between tries, 3,000 history reads a run', () => {
    expect(BACKUP_RETRY_MS).toBe(3 * HOUR);
    expect(BACKUP_READ_BUDGET).toBe(3_000);
  });

  it('gives both to the kit, beside the settings it already had', () => {
    startBackup(ctx(), {});
    expect(startServiceBackup).toHaveBeenCalledTimes(1);
    const options = vi.mocked(startServiceBackup).mock.calls[0]?.[1];
    expect(options).toMatchObject({
      at: BACKUP_AT,
      retryMs: 3 * HOUR,
      budget: 3_000,
    });
  });

  it('does not try again within 3 hours of a run, and does at 3 hours', async () => {
    startBackup(ctx(), {});
    // The kit's own check runs every few minutes; it, not the service, spaces the tries.
    expect(everyMs).toBeLessThan(BACKUP_RETRY_MS);

    expect(await checkAt(4, 59)).toBe(false); // not yet 05:00
    expect(await checkAt(5, 0)).toBe(true); // the day's run
    expect(await checkAt(5, 30)).toBe(false); // the kit's default would try again here
    expect(await checkAt(6, 0)).toBe(false);
    expect(await checkAt(7, 59)).toBe(false);
    expect(await checkAt(8, 0)).toBe(true); // 3 hours after the run
    expect(await checkAt(8, 30)).toBe(false);
    expect(await checkAt(10, 59)).toBe(false);
    expect(await checkAt(11, 0)).toBe(true);
  });

  it('makes 7 tries from 05:00 to the end of the day, not the kit default of about 38', async () => {
    startBackup(ctx(), {});
    let tries = 0;
    for (let minute = 5 * 60; minute < 24 * 60; minute += 5) {
      if (await checkAt(Math.floor(minute / 60), minute % 60)) tries++;
    }
    expect(tries).toBe(7); // 05:00, 08:00, 11:00, 14:00, 17:00, 20:00, 23:00
  });
});
