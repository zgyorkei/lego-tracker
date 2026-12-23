import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryLogger, updateSettings, type ServiceContext } from 'desktop-kit/service';
import { DATABASE_VARIABLE, KEY_VARIABLE } from './firestoreTarget';
import { quotaDay } from '../src/lib/dailyRun';
import { CATCH_UP_CHECK_MS, NOT_SET_UP, pricesRoutes, startPrices } from './pricesService';
import { STATUS_FILE, type RefreshJob, type RefreshStatus } from './refresh';

// The stub token endpoint answers with a value built at run time, so no literal
// credential sits in the file; no test reads it, only that a token came back.
const STUB_TOKEN = ['placeholder', 'value'].join('-');

const STATUS: RefreshStatus = {
  machine: 'MINI-PC',
  dailyAt: '04:00',
  account: { uid: 'u1', from: 'app' },
  running: null,
  lastRun: null,
  quota: null,
  missedDaily: null,
};

function fakeJob(o: Partial<RefreshJob> = {}): RefreshJob {
  return {
    runDaily: vi.fn(),
    catchUpDaily: vi.fn(async () => null),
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
async function serve(job: RefreshJob, handler = pricesRoutes(job)) {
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

// startPrices on a PC whose lease is solo: Firestore is found from the key file
// and database variables alone. The key is generated for the test (an RSA key
// written to a temporary folder and deleted), signing only against a stub of
// Google's token endpoint and Firestore; nothing leaves the PC and no real key
// file is read. No shop is read either: the first heartbeat is all that runs.
describe('startPrices, with no shared lease', () => {
  const KEY_PROJECT = 'key-project-12345';
  const NAMED = 'named-database-1';
  const KEY_EMAIL = 'from-the-variable@example.iam.gserviceaccount.com';
  const UID = 'abcDEF123';
  const { privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });

  let home: string;
  let keyFile: string;
  let abort: AbortController;
  let stopped: Array<() => Promise<void>>;

  /** What was asked of Google and Firestore, and which key signed. */
  function stubFetch() {
    const urls: string[] = [];
    const issuers: string[] = [];
    const impl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      urls.push(url);
      if (url.startsWith('https://oauth2.googleapis.com/')) {
        const assertion = new URLSearchParams(String(init?.body)).get('assertion') ?? '';
        const payload = JSON.parse(
          Buffer.from(assertion.split('.')[1] ?? '', 'base64url').toString('utf8')
        );
        issuers.push(String(payload.iss));
        return Response.json({ access_token: STUB_TOKEN, expires_in: 3600 });
      }
      if (url.endsWith(':commit')) return Response.json({});
      if (url.endsWith(':runQuery')) return Response.json([]);
      return Response.json(
        { error: { status: 'NOT_FOUND', message: 'Not found' } },
        { status: 404 }
      );
    }) as typeof fetch;
    return { impl, urls, issuers };
  }

  /** The service as the kit's host starts it, with a context of the test's own. */
  function start(env: Record<string, string>, stub = stubFetch()) {
    const log = memoryLogger();
    const ctx = {
      name: 'lt-prices',
      app: 'lego-tracker',
      kind: 'leased',
      machine: { id: 'test-machine', name: 'TEST-PC' },
      log,
      signal: abort.signal,
      dataDir: path.join(home, 'data', 'lt-prices'),
      daily: vi.fn(),
      status: vi.fn(),
    } as unknown as ServiceContext;
    const started = startPrices(ctx, env, stub.impl);
    stopped.push(started.stop);
    return { started, log, stub, ctx };
  }

  async function until(done: () => boolean) {
    for (let i = 0; i < 250 && !done(); i++) await new Promise((r) => setTimeout(r, 20));
    expect(done()).toBe(true);
  }

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'lt-prices-start-'));
    keyFile = path.join(home, 'key.json');
    fs.writeFileSync(
      keyFile,
      JSON.stringify({
        type: 'service_account',
        project_id: KEY_PROJECT,
        client_email: KEY_EMAIL,
        private_key: privateKey,
      })
    );
    // Solo: the lease names no Firestore, so only the variables can.
    updateSettings(home, (s) => {
      s.lease = 'solo';
    });
    abort = new AbortController();
    stopped = [];
  });

  afterEach(async () => {
    abort.abort();
    await Promise.all(stopped.map((stop) => stop()));
    fs.rmSync(home, { recursive: true, force: true });
  });

  it("writes its heartbeat to the key file's project and the named database", async () => {
    const { started, log, stub } = start({
      [KEY_VARIABLE]: keyFile,
      [DATABASE_VARIABLE]: NAMED,
      BRICK_TRACKER_UID: UID,
    });
    await until(() => stub.urls.some((u) => u.endsWith(':commit')));
    const commit = stub.urls.find((u) => u.endsWith(':commit'));
    expect(commit).toBe(
      `https://firestore.googleapis.com/v1/projects/${KEY_PROJECT}/databases/${NAMED}/documents:commit`
    );
    expect(stub.issuers[0]).toBe(KEY_EMAIL);
    expect(log.lines.some((l) => l.includes(NOT_SET_UP))).toBe(false);
    expect(started.http).toBeTypeOf('function');
  });

  it('reads the (default) database, with a warning, when no database is named', async () => {
    const { log, stub } = start({ [KEY_VARIABLE]: keyFile, BRICK_TRACKER_UID: UID });
    await until(() => stub.urls.some((u) => u.endsWith(':commit')));
    expect(stub.urls.find((u) => u.endsWith(':commit'))).toBe(
      `https://firestore.googleapis.com/v1/projects/${KEY_PROJECT}/databases/(default)/documents:commit`
    );
    expect(log.lines.some((l) => l.includes('(default)') && l.includes(DATABASE_VARIABLE))).toBe(
      true
    );
  });

  it('says Firestore is not set up, naming both routes, when neither is set', async () => {
    // No BRICK_TRACKER_UID here: with one, setAccount answers without asking Firestore.
    const { started, log, stub } = start({});
    expect(log.lines.some((l) => l.includes(NOT_SET_UP))).toBe(true);
    // No heartbeat, no sign-in: nothing is asked of Google or Firestore.
    expect(stub.urls).toEqual([]);
    const call = await serve(fakeJob(), started.http);
    const res = await call('/account', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uid: UID }),
    });
    expect(res.status).toBe(502);
    expect(((await res.json()) as { error: string }).error).toBe(NOT_SET_UP);
    expect(NOT_SET_UP).toContain(KEY_VARIABLE);
    expect(NOT_SET_UP).toContain('desktop-kit-service lease app add lego-tracker');
    expect(stub.urls).toEqual([]);
  });

  it('refuses a database variable that is not a database id, and reads nothing', async () => {
    const { log, stub } = start({
      [KEY_VARIABLE]: keyFile,
      [DATABASE_VARIABLE]: 'NOT valid',
      BRICK_TRACKER_UID: UID,
    });
    expect(log.lines.some((l) => l.includes('no prices are refreshed'))).toBe(true);
    await new Promise((r) => setTimeout(r, 100));
    expect(stub.urls).toEqual([]);
  });

  it('refuses a key file variable that names no usable key, in words that leave out the path', () => {
    const gone = path.join(home, 'gone.json');
    const { log, stub } = start({ [KEY_VARIABLE]: gone, BRICK_TRACKER_UID: UID });
    const said = log.lines.filter((l) => l.includes('no prices are refreshed'));
    expect(said.length).toBeGreaterThan(0);
    expect(log.lines.join('\n')).not.toContain(gone);
    expect(stub.urls).toEqual([]);
  });

  describe('the free quota used up (LT.FIRESTORE-QUOTA.FIX-8)', () => {
    const variables = () => ({
      [KEY_VARIABLE]: keyFile,
      [DATABASE_VARIABLE]: NAMED,
      BRICK_TRACKER_UID: UID,
    });
    const statusFile = () => path.join(home, 'data', 'lt-prices', STATUS_FILE);
    const saved = () => JSON.parse(fs.readFileSync(statusFile(), 'utf8'));

    it('puts it in the service status and the log, and sends nothing more to Firestore', async () => {
      const base = stubFetch();
      // Firestore answers every write with the free quota's refusal.
      const stub = {
        ...base,
        impl: (async (input: RequestInfo | URL, init?: RequestInit) => {
          if (String(input).endsWith(':commit')) {
            base.urls.push(String(input));
            return Response.json(
              { error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded.' } },
              { status: 429 }
            );
          }
          return base.impl(input, init);
        }) as typeof fetch,
      };
      const { ctx, log } = start(variables(), stub);
      await until(() => vi.mocked(ctx.status).mock.calls.length > 0);
      expect(ctx.status).toHaveBeenCalledWith(
        expect.stringMatching(/^Firebase quota used up, resumes about /)
      );
      expect(log.lines.some((l) => l.includes('Firebase quota used up'))).toBe(true);

      // One refused heartbeat, then silence: no poll and no second beat reach Firestore.
      const commits = () => base.urls.filter((u) => u.endsWith(':commit')).length;
      expect(commits()).toBe(1);
      await new Promise((r) => setTimeout(r, 150));
      expect(commits()).toBe(1);
      expect(base.urls.some((u) => u.endsWith(':runQuery'))).toBe(false);
    });

    it('makes up the day the quota stopped from its own timer once the quota is back, and only then', async () => {
      // Only the intervals are faked: the host's `daily` would not run it (it never retries a failed day).
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
      try {
        const dataDir = path.join(home, 'data', 'lt-prices');
        fs.mkdirSync(dataDir, { recursive: true });
        const now = new Date();
        fs.writeFileSync(
          statusFile(),
          JSON.stringify({
            missedDaily: {
              day: quotaDay(now),
              until: new Date(now.getTime() - 1000).toISOString(),
              startedAt: new Date(now.getTime() - 3_600_000).toISOString(),
              finishedAt: new Date(now.getTime() - 3_600_000).toISOString(),
            },
          })
        );
        const { stub, ctx } = start(variables());
        await until(() => stub.urls.some((u) => u.endsWith(':commit')));
        // Nothing yet: the timer has not come round.
        expect(fs.readFileSync(statusFile(), 'utf8')).not.toContain('lastRun');
        expect(stub.urls.some((u) => u.includes('refreshRequests/daily-'))).toBe(false);

        await vi.advanceTimersByTimeAsync(CATCH_UP_CHECK_MS);
        await until(() => saved().lastRun?.outcome === 'done');
        expect(saved().lastRun).toMatchObject({ kind: 'daily', day: quotaDay(now) });
        expect(saved().missedDaily).toBeUndefined();
        expect(stub.urls.some((u) => u.includes('refreshRequests/daily-'))).toBe(true);
        expect(ctx.status).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    });

    it('stops the timer with the service', async () => {
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
      try {
        const { started } = start(variables());
        expect(vi.getTimerCount()).toBeGreaterThan(0);
        await started.stop();
        abort.abort();
        expect(vi.getTimerCount()).toBe(0);
      } finally {
        vi.useRealTimers();
      }
    });
  });
});
