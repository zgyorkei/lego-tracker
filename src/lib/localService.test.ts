import { describe, expect, it, vi } from 'vitest';
import {
  checkLocalService,
  checkLookupService,
  checkServiceGemini,
  lastRunLine,
  LOCAL_SERVICE_URL,
  lookupRunning,
  notHereLine,
  startServiceRefresh,
  viewFromHealth,
  type ServiceLastRun,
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
    expect(viewFromHealth(health({ state: 'running', holds: true }))).toEqual({
      kind: 'here',
      machine: 'LAPTOP',
    });
    expect(viewFromHealth(health({ state: 'waiting', holder: 'MINI-PC' }))).toEqual({
      kind: 'standby',
      holder: 'MINI-PC',
      state: 'waiting',
    });
    expect(viewFromHealth(health())).toEqual({ kind: 'standby', holder: null, state: null });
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

  it('names the machine that ran the last refresh', () => {
    const run: ServiceLastRun = {
      kind: 'daily',
      startedAt: '2026-12-01T03:00:00.000Z',
      finishedAt: '2026-12-01T03:10:00.000Z',
      outcome: 'done',
      machine: 'MINI-PC',
      sets: 12,
      priced: 11,
    };
    expect(lastRunLine(run)).toMatch(/^Daily refresh .* on MINI-PC: 11 of 12 sets$/);
    expect(lastRunLine({ ...run, outcome: 'failed', note: 'no browser' })).toMatch(
      /failed .* on MINI-PC: no browser$/
    );
    expect(lastRunLine(null)).toMatch(/No refresh/);
  });

  it('says the service is not running here and who runs the refresh', () => {
    expect(notHereLine({ kind: 'absent' })).toMatch(
      /not running on this PC.*lease runs the 04:00 refresh/
    );
    expect(notHereLine({ kind: 'standby', holder: 'MINI-PC', state: 'waiting' })).toBe(
      "MINI-PC holds Brick Tracker's lease and runs the 04:00 refresh."
    );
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
