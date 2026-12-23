// lt-backup and the free quota being used up (LT.FIRESTORE-QUOTA.FIX-8). The kit's reader does
// the reading, so what is tested is what this service puts in front of it: a quota-aware fetch,
// and the status line and log. The kit's own backup is replaced here (its own specs cover it).

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startServiceBackup, updateSettings, type ServiceContext } from 'desktop-kit/service';
import { isFirestoreQuotaError } from '../src/lib/quotaReset';
import { backupQuota, startBackup } from './backupService';

vi.mock('desktop-kit/service', async (importOriginal) => {
  const real = await importOriginal<typeof import('desktop-kit/service')>();
  return {
    ...real,
    startServiceBackup: vi.fn(() => ({ stop: vi.fn(async () => {}), http: vi.fn() })),
  };
});

const T0 = new Date('2026-12-01T10:00:00Z');
const QUOTA_BODY = JSON.stringify({
  error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded.' },
});

describe('lt-backup and the free quota used up', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const context = () => {
    const log = { warn: vi.fn(), info: vi.fn() };
    const status = vi.fn();
    return {
      ctx: { log, status } as unknown as Pick<ServiceContext, 'log' | 'status'>,
      log,
      status,
    };
  };

  describe('backupQuota', () => {
    it('puts the sentence in the log and the service status when the quota runs out', () => {
      const { ctx, log, status } = context();
      const { memory, stop } = backupQuota(ctx);
      memory.markOut();
      expect(status).toHaveBeenCalledTimes(1);
      expect(status.mock.calls[0][0]).toMatch(/^Firebase quota used up, resumes about /);
      expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('nothing is read until then'));
      stop();
    });

    it('clears the status line by itself once the time has passed, without anyone asking', async () => {
      const { ctx, log, status } = context();
      const { memory, stop } = backupQuota(ctx);
      memory.markOut();
      // The reset is at 08:00 UTC the next morning, the retry two minutes after: the kit asks only at
      // its next try, up to three hours on, so this service's own timer is what lets go.
      await vi.advanceTimersByTimeAsync(22 * 3_600_000);
      expect(status).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(3_600_000);
      expect(status).toHaveBeenCalledTimes(2);
      expect(status).toHaveBeenLastCalledWith();
      expect(log.info).toHaveBeenCalledWith('backup: the Firebase quota is back');
      expect(memory.out()).toBeNull();
      stop();
    });

    it('stops its timer with the service', async () => {
      const { ctx, status } = context();
      const { memory, stop } = backupQuota(ctx);
      memory.markOut();
      stop();
      await vi.advanceTimersByTimeAsync(48 * 3_600_000);
      expect(status).toHaveBeenCalledTimes(1);
    });
  });

  describe('startBackup', () => {
    let home: string;
    beforeEach(() => {
      home = fs.mkdtempSync(path.join(os.tmpdir(), 'lt-backup-quota-'));
      // Solo: the lease names no Firestore, and the home is this test's own.
      updateSettings(home, () => {});
      vi.mocked(startServiceBackup).mockClear();
    });
    afterEach(() => {
      fs.rmSync(home, { recursive: true, force: true });
    });

    function start(inner: typeof fetch) {
      const { ctx, log, status } = context();
      const full = {
        ...ctx,
        app: 'lego-tracker',
        dataDir: path.join(home, 'data', 'lt-backup'),
      } as unknown as ServiceContext;
      const started = startBackup(full, {}, inner);
      const options = vi.mocked(startServiceBackup).mock.calls[0][1];
      return { started, options, log, status };
    }

    it('gives the kit a fetch that refuses the quota in words and then sends nothing', async () => {
      const inner = vi.fn(async () => new Response(QUOTA_BODY, { status: 429 }));
      const { options, status, started } = start(inner as unknown as typeof fetch);
      const f = options.fetch!;

      const first = (await f('https://firestore.googleapis.com/v1/x').catch(
        (e: unknown) => e
      )) as Error;
      expect(isFirestoreQuotaError(first)).toBe(true);
      expect(first.message).toMatch(/^Firebase quota used up, resumes about /);
      expect(status).toHaveBeenCalledWith(first.message);

      await expect(f('https://firestore.googleapis.com/v1/y')).rejects.toThrow(/quota used up/);
      expect(inner).toHaveBeenCalledTimes(1);
      await started.stop();
    });

    it('lets an ordinary answer through untouched', async () => {
      const inner = vi.fn(async () => new Response('{"ok":true}', { status: 200 }));
      const { options, status, started } = start(inner as unknown as typeof fetch);
      const res = await options.fetch!('https://firestore.googleapis.com/v1/x');
      expect(await res.json()).toEqual({ ok: true });
      expect(status).not.toHaveBeenCalled();
      await started.stop();
    });

    it('stops the kit’s backup and its own timer together', async () => {
      const kitStop = vi.fn(async () => {});
      vi.mocked(startServiceBackup).mockReturnValueOnce({
        stop: kitStop,
        http: vi.fn(),
      } as unknown as ReturnType<typeof startServiceBackup>);
      const inner = vi.fn(async () => new Response(QUOTA_BODY, { status: 429 }));
      const { options, status, started } = start(inner as unknown as typeof fetch);
      await options.fetch!('https://firestore.googleapis.com/v1/x').catch(() => {});
      await started.stop();
      expect(kitStop).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(48 * 3_600_000);
      expect(status).toHaveBeenCalledTimes(1);
    });
  });
});
