// service/prices.mjs in desktop-kit's own service host, as a machine runs it:
// registered by its absolute path, switched on, on a solo lease, on
// 127.0.0.1 with a free port and a settings folder of its own. Firestore is
// not set up here (no shared lease), so the routes say so; no browser starts.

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
import { viewFromHealth } from '../src/lib/localService';
import { NOT_SET_UP } from './pricesService';

const ORIGIN = 'https://lego-tracker.example';

describe('the lt-prices service in the kit host', () => {
  let home: string;
  let host: ServiceHost;
  const log = memoryLogger();

  beforeAll(async () => {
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
    host = await startServiceHost({
      home,
      port: 0,
      control: false,
      log,
      version: 'test',
      // Before 04:00, so the day's run is not due during the test.
      now: () => new Date('2026-12-01T03:00:00'),
    });
    for (let i = 0; i < 100 && host.stateOf('lt-prices') !== 'running'; i++)
      await new Promise((r) => setTimeout(r, 100));
  }, 30_000);

  afterAll(async () => {
    await host?.stop();
    fs.rmSync(home, { recursive: true, force: true });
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

  it('says Firestore is not set up when there is no shared lease', async () => {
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
});
