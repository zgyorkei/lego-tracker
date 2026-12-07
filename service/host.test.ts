// service/prices.mjs and service/lookup.mjs in desktop-kit's own service host,
// as a machine runs them: registered by their absolute paths, switched on, on
// a solo lease, on 127.0.0.1 with a free port and a settings folder of its
// own. Firestore is not set up here (no key file variable, no shared lease), so
// the routes say so; no browser starts.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  memoryLogger,
  registerService,
  startServiceHost,
  updateSettings,
  type ServiceHost,
} from 'desktop-kit/service';
import { lookupRunning, viewFromHealth } from '../src/lib/localService';
import { NOT_SET_UP } from './pricesService';

const ORIGIN = 'https://lego-tracker.example';

describe('the lt-prices service in the kit host', () => {
  // The host runs the services in this process, so on a PC where the user has set
  // these (the key file, the database, the account) it would read the real
  // Firestore: they are removed for the test and put back after it.
  const VARIABLES = [
    'BRICK_TRACKER_FIRESTORE_KEY_FILE',
    'BRICK_TRACKER_FIRESTORE_DATABASE',
    'BRICK_TRACKER_UID',
  ] as const;
  const saved = VARIABLES.map((v) => process.env[v]);
  let home: string;
  let host: ServiceHost;
  const log = memoryLogger();

  beforeAll(async () => {
    for (const v of VARIABLES) delete process.env[v];
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'lt-service-home-'));
    updateSettings(home, (s) => {
      s.lease = 'solo';
      s.origins = [ORIGIN];
    });
    registerService(home, 'lt-prices', {
      module: path.resolve('service/prices.mjs'),
      app: 'lego-tracker',
      kind: 'leased',
      on: true,
    });
    registerService(home, 'lt-lookup', {
      module: path.resolve('service/lookup.mjs'),
      app: 'lego-tracker',
      kind: 'local',
      on: true,
    });
    host = await startServiceHost({
      home,
      port: 0,
      control: false,
      log,
      version: 'test',
      // Before 04:00, so the day's run is not due during the test.
      now: () => new Date('2026-12-01T03:00:00'),
    });
    const started = () =>
      host.stateOf('lt-prices') === 'running' && host.stateOf('lt-lookup') === 'running';
    for (let i = 0; i < 100 && !started(); i++) await new Promise((r) => setTimeout(r, 100));
  }, 30_000);

  afterAll(async () => {
    await host?.stop();
    fs.rmSync(home, { recursive: true, force: true });
    VARIABLES.forEach((v, i) => {
      if (saved[i] === undefined) delete process.env[v];
      else process.env[v] = saved[i];
    });
  });

  const call = (route: string, init: RequestInit = {}) =>
    fetch(`${host.url}${route}`, { ...init, headers: { Origin: ORIGIN, ...init.headers } });

  it('runs on the lease holder, as the health route tells the page', async () => {
    expect(host.stateOf('lt-prices')).toBe('running');
    const res = await call('/health?app=lego-tracker');
    expect(viewFromHealth(await res.json())).toMatchObject({ kind: 'here' });
  });

  it('reports its status to the page, with no account yet', async () => {
    const res = await call('/services/lt-prices/status');
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(await res.json()).toMatchObject({
      dailyAt: '04:00',
      account: null,
      running: null,
      lastRun: null,
    });
  });

  it('says Firestore is not set up when there is no key file variable and no shared lease', async () => {
    const res = await call('/services/lt-prices/account', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uid: 'abc123' }),
    });
    expect(res.status).toBe(502);
    expect((await res.json()).error).toBe(NOT_SET_UP);
    expect(log.lines.some((l) => l.includes(NOT_SET_UP))).toBe(true);
  });

  it('answers no page from another site', async () => {
    const res = await fetch(`${host.url}/services/lt-prices/status`, {
      headers: { Origin: 'https://elsewhere.example' },
    });
    expect(res.status).toBe(403);
  });

  it('runs lt-lookup too, as the health route tells the page', async () => {
    expect(host.stateOf('lt-lookup')).toBe('running');
    const res = await call('/health?app=lego-tracker');
    expect(lookupRunning(await res.json())).toBe(true);
  });

  it("answers the lookup routes for the page, and checks them as the website's do", async () => {
    const res = await call(`/services/lt-lookup/api/lego/${encodeURIComponent('31393;x')}`);
    expect(res.status).toBe(400);
    expect(res.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    const prices = await call('/services/lt-lookup/api/prices-batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ setNumbers: ['31393'], sources: [] }),
    });
    expect(prices.status).toBe(400);
    expect((await prices.json()).error).toBe('No price sources provided');
  });

  it('lets a page reach no other route through lt-lookup', async () => {
    const res = await call('/services/lt-lookup/api/planned-sets/abcdefabcdefabcdefabcdef');
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'Not found' });
  });

  it('tells the page whether it can teach, as a yes or no', async () => {
    const res = await call('/services/lt-lookup/teach');
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    const body = await res.json();
    expect(Object.keys(body)).toEqual(['gemini']);
    expect(typeof body.gemini).toBe('boolean');
  });
});
