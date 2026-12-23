import { describe, expect, it, vi } from 'vitest';
import {
  checkLocalService,
  checkLookupService,
  checkServiceGemini,
  lastRunLine,
  LOCAL_SERVICE_URL,
  lookupRunning,
  notHereLine,
  quotaLine,
  runningLine,
  startServiceRefresh,
  viewFromHealth,
  type ServiceLastRun,
  type ServiceRefreshStatus,
} from './localService';

const health = (o: { state?: string; holds?: boolean; holder?: string } = {}) => ({
  ok: true,
  service: 'desktop-kit-service',
  version: '0.1.0',
  machine: { id: 'a', name: 'LAPTOP' },
  services: o.state
    ? [{ name: 'lt-prices', app: 'lego-tracker', kind: 'leased', state: o.state }]
    : [],
  app: {
    name: 'lego-tracker',
    holdsLease: o.holds ?? false,
    ...(o.holder ? { holder: { id: 'b', name: o.holder } } : {}),
  },
});

describe('the local service, as the website sees it', () => {
  it('is here only when lt-prices runs and this PC holds the lease', () => {
    // No view carries a machine name, even when the health route names one.
    expect(viewFromHealth(health({ state: 'running', holds: true }))).toEqual({ kind: 'here' });
    expect(viewFromHealth(health({ state: 'waiting', holder: 'MINI-PC' }))).toEqual({
      kind: 'standby',
      state: 'waiting',
    });
    expect(viewFromHealth(health())).toEqual({ kind: 'standby', state: null });
    expect(viewFromHealth({ ok: true, service: 'something-else' })).toEqual({ kind: 'absent' });
    expect(viewFromHealth(null)).toEqual({ kind: 'absent' });
  });

  it('is absent when nothing answers on 127.0.0.1', async () => {
    const refused = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;
    expect(await checkLocalService(refused)).toEqual({ kind: 'absent' });
  });

  it('asks the health route about lego-tracker', async () => {
    const f = vi.fn(
      async () => new Response(JSON.stringify(health({ state: 'running', holds: true })))
    ) as unknown as typeof fetch;
    await checkLocalService(f);
    expect(vi.mocked(f).mock.calls[0][0]).toBe(`${LOCAL_SERVICE_URL}/health?app=lego-tracker`);
  });

  it('starts a refresh with a POST to the service route, and reads a busy answer', async () => {
    const f = vi.fn(
      async () => new Response(JSON.stringify({ started: false }), { status: 409 })
    ) as unknown as typeof fetch;
    expect(await startServiceRefresh(f)).toBe(false);
    const [url, init] = vi.mocked(f).mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${LOCAL_SERVICE_URL}/services/lt-prices/refresh`);
    expect(init.method).toBe('POST');
  });

  it('says what the service answered when it fails', async () => {
    const f = vi.fn(
      async () => new Response(JSON.stringify({ error: 'Service not running' }), { status: 503 })
    ) as unknown as typeof fetch;
    await expect(startServiceRefresh(f)).rejects.toThrow('Service not running');
  });

  it('says when the last refresh ran and how it went, never on which machine', () => {
    const run: ServiceLastRun = {
      kind: 'daily',
      startedAt: '2026-12-01T03:00:00.000Z',
      finishedAt: '2026-12-01T03:10:00.000Z',
      outcome: 'done',
      machine: 'MINI-PC',
      sets: 12,
      priced: 11,
    };
    expect(lastRunLine(run)).toMatch(/^Daily refresh [^:]*\d{2}:\d{2}: 11 of 12 sets$/);
    expect(lastRunLine({ ...run, outcome: 'failed', note: 'no browser' })).toMatch(
      /^Daily refresh failed .*: no browser$/
    );
    expect(lastRunLine({ ...run, outcome: 'skipped', note: 'no sets' })).toMatch(/: no sets$/);
    for (const line of [
      lastRunLine(run),
      lastRunLine({ ...run, outcome: 'failed', note: 'no browser' }),
    ])
      expect(line).not.toMatch(/MINI-PC/);
    expect(lastRunLine(null)).toMatch(/No refresh/);
  });

  it('says how far a running refresh is, without a machine', () => {
    expect(runningLine({ done: 12, total: 64 })).toBe('Refreshing prices: 12 of 64');
  });

  describe('the free quota used up (LT.FIRESTORE-QUOTA.FIX-8)', () => {
    const status = (o: Partial<ServiceRefreshStatus> = {}): ServiceRefreshStatus => ({
      machine: 'MINI-PC',
      dailyAt: '04:00',
      account: null,
      running: null,
      lastRun: null,
      ...o,
    });
    const quota = {
      until: '2026-12-01T08:02:00.000Z',
      text: 'Firebase quota used up, resumes about 09:02',
    };

    it("says the service's sentence, and nothing when the quota is not out", () => {
      expect(quotaLine(status({ quota }))).toBe('Firebase quota used up, resumes about 09:02.');
      expect(quotaLine(status({ quota: null }))).toBeNull();
      expect(quotaLine(null)).toBeNull();
    });

    it('says nothing for an older service, which sends neither field', () => {
      // No quota and no missedDaily fields at all.
      expect(quotaLine(status())).toBeNull();
    });

    it("adds that today's refresh runs once then, when the quota stopped it", () => {
      expect(
        quotaLine(status({ quota, missedDaily: { day: '2026-12-01', until: quota.until } }))
      ).toBe("Firebase quota used up, resumes about 09:02. Today's refresh runs once then.");
    });

    it('never names the machine', () => {
      const line = quotaLine(
        status({ quota, missedDaily: { day: '2026-12-01', until: quota.until } })
      );
      expect(line).not.toMatch(/MINI-PC/);
    });
  });

  it('says the service is not running here, without naming the machine that runs it', () => {
    expect(notHereLine({ kind: 'absent' })).toMatch(
      /not running on this PC.*lease runs the 04:00 refresh/
    );
    expect(notHereLine({ kind: 'standby', state: 'waiting' })).toBe(
      "The local service runs on this PC, but its price refresh does not: the PC that holds Brick Tracker's lease runs it."
    );
    expect(notHereLine({ kind: 'standby', state: 'failed' })).toMatch(/failed to start/);
  });
});

describe('the lookup service, as the website sees it', () => {
  const withLookup = (state: string, holds = false) => ({
    ...health({ holds }),
    services: [{ name: 'lt-lookup', app: 'lego-tracker', kind: 'local', state }],
  });

  it('is up when lt-lookup runs on this PC, whoever holds the lease', () => {
    expect(lookupRunning(withLookup('running'))).toBe(true);
    expect(lookupRunning(withLookup('running', true))).toBe(true);
    expect(lookupRunning(withLookup('starting'))).toBe(false);
    expect(lookupRunning(withLookup('failed'))).toBe(false);
    expect(lookupRunning(health({ state: 'running', holds: true }))).toBe(false);
    expect(lookupRunning({ ...withLookup('running'), service: 'something-else' })).toBe(false);
    expect(lookupRunning(null)).toBe(false);
  });

  it('is down when nothing answers on 127.0.0.1 or the health route refuses', async () => {
    const refused = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;
    expect(await checkLookupService(refused)).toBe(false);
    const forbidden = vi.fn(
      async () => new Response(JSON.stringify({ error: 'Not allowed' }), { status: 403 })
    ) as unknown as typeof fetch;
    expect(await checkLookupService(forbidden)).toBe(false);
    const up = vi.fn(
      async () => new Response(JSON.stringify(withLookup('running')))
    ) as unknown as typeof fetch;
    expect(await checkLookupService(up)).toBe(true);
    expect(vi.mocked(up).mock.calls[0][0]).toBe(`${LOCAL_SERVICE_URL}/health?app=lego-tracker`);
  });

  it('asks lt-lookup whether it has a Gemini key to teach with', async () => {
    const answer = (body: unknown, status = 200) =>
      vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
    const yes = answer({ gemini: true });
    expect(await checkServiceGemini(yes)).toBe(true);
    expect(vi.mocked(yes).mock.calls[0][0]).toBe(`${LOCAL_SERVICE_URL}/services/lt-lookup/teach`);
    expect(await checkServiceGemini(answer({ gemini: false }))).toBe(false);
    expect(await checkServiceGemini(answer({ error: 'Service not running' }, 503))).toBeNull();
    expect(await checkServiceGemini(answer({ gemini: 'yes' }))).toBeNull();
    const refused = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;
    expect(await checkServiceGemini(refused)).toBeNull();
  });
});
