import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { pricesRoutes } from './pricesService';
import type { RefreshJob, RefreshStatus } from './refresh';

const STATUS: RefreshStatus = {
  machine: 'MINI-PC',
  dailyAt: '04:00',
  account: { uid: 'u1', from: 'app' },
  running: null,
  lastRun: null,
};

function fakeJob(o: Partial<RefreshJob> = {}): RefreshJob {
  return {
    runDaily: vi.fn(),
    runRequest: vi.fn(),
    account: vi.fn(async () => null),
    refreshNow: vi.fn(() => ({ started: true })),
    status: vi.fn(async () => STATUS),
    setAccount: vi.fn(async () => 'set' as const),
    ...o,
  };
}

let server: http.Server | undefined;
afterEach(async () => {
  await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
  server = undefined;
});

/** The routes as the kit's host mounts them: /services/lt-prices stripped, anything else to next(). */
async function serve(job: RefreshJob) {
  const handler = pricesRoutes(job);
  server = http.createServer((req, res) =>
    handler(req, res, () => {
      res.writeHead(404).end();
    })
  );
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', () => r()));
  const { port } = server.address() as AddressInfo;
  return (route: string, init?: RequestInit) => fetch(`http://127.0.0.1:${port}${route}`, init);
}

describe("the lt-prices service's routes", () => {
  it('reports the status', async () => {
    const call = await serve(fakeJob());
    const res = await call('/status');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(STATUS);
  });

  it('starts a refresh, or says one is running', async () => {
    const job = fakeJob();
    const call = await serve(job);
    expect((await call('/refresh', { method: 'POST' })).status).toBe(202);
    vi.mocked(job.refreshNow).mockReturnValue({ started: false });
    const busy = await call('/refresh', { method: 'POST' });
    expect(busy.status).toBe(409);
    expect(await busy.json()).toMatchObject({ started: false });
  });

  it('takes an account only as a Firebase user id', async () => {
    const job = fakeJob();
    const call = await serve(job);
    const post = (body: string) =>
      call('/account', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
    expect((await post(JSON.stringify({ uid: '../etc' }))).status).toBe(400);
    expect((await post('not json')).status).toBe(400);
    expect((await post(JSON.stringify({ uid: 'x'.repeat(5000) }))).status).toBe(400);
    const ok = await post(JSON.stringify({ uid: 'abcDEF123', replace: true }));
    expect(ok.status).toBe(200);
    expect(job.setAccount).toHaveBeenCalledWith('abcDEF123', true);
  });

  it('answers a Firestore problem in words', async () => {
    const call = await serve(
      fakeJob({
        status: vi.fn(async () => {
          throw new Error('Firestore refused the read (403 PERMISSION_DENIED)');
        }),
      })
    );
    const res = await call('/status');
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({
      error: 'Firestore refused the read (403 PERMISSION_DENIED)',
    });
  });

  it('leaves other routes to the host', async () => {
    const call = await serve(fakeJob());
    expect((await call('/elsewhere')).status).toBe(404);
    expect((await call('/status', { method: 'POST' })).status).toBe(404);
  });
});
