// What lt-backup leaves in its backup folder when the service is told to stop in the middle of a
// run (DK.TRAY.EXIT.LT-CHECK): the tray's Exit aborts every service of the app, the host then calls
// stop() on each. The kit is the real one here (startServiceBackup, its Firestore reader, its
// BackupWriter and its atomic files); only Google's token endpoint and Firestore are a stub, so the
// reads can be cut at a chosen request. Nothing leaves the PC: the key is generated for the spec
// and global fetch is the stub, so even the sign-in call stays here.
//
// What must hold: a cut run writes no file (nothing half-written, no leftover temporary file),
// the newest copy stays byte for byte what the last good run wrote, the cut run does not mark the
// day done, and the next run, after the app opens again, makes a whole copy at once.

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryLogger, updateSettings, type ServiceContext } from 'desktop-kit/service';
import { DIR_VARIABLE, UID_VARIABLE, startBackup } from './backupService';
import { DATABASE_VARIABLE, KEY_VARIABLE } from './firestoreTarget';

// The stub token endpoint answers with a value built at run time, so no literal credential sits
// in the file.
const STUB_TOKEN = ['placeholder', 'value'].join('-');
const PROJECT = 'key-project-12345';
const DATABASE = 'named-database-1';
const UID = 'abcDEF123';

const DAY_1 = new Date(2026, 11, 1, 5, 30);
const DAY_2 = new Date(2026, 11, 2, 5, 30);
const DAY_2_LATER = new Date(2026, 11, 2, 5, 31);

const { privateKey } = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});

interface Row {
  id: string;
  createdAt: string;
}

const aborted = () => new DOMException('This operation was aborted', 'AbortError');

/** Every file under a folder, by its path inside it (with / ), with its text. */
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) walk(full);
      else out[path.relative(dir, full).split(path.sep).join('/')] = fs.readFileSync(full, 'utf8');
    }
  };
  if (fs.existsSync(dir)) walk(dir);
  return out;
}

const named = (files: Record<string, string>, tail: string): string | undefined =>
  Object.keys(files).find((f) => f.endsWith(tail));
const leftovers = (files: Record<string, string>): string[] =>
  Object.keys(files).filter((f) => /\.tmp$|\.corrupt-/.test(f));

describe('lt-backup when the service is told to stop in the middle of a run', () => {
  let home: string;
  let backups: string;
  let keyFile: string;
  let job: ((signal: AbortSignal) => unknown) | undefined;
  /** The set's price history as Firestore holds it. */
  let rows: Row[];
  /** Called on each read before it is answered: a collection or document path. May abort and throw. */
  let hook: ((what: string) => void | Promise<void>) | undefined;
  const reads: string[] = [];
  const outside: string[] = [];

  const docName = (p: string) => `projects/${PROJECT}/databases/${DATABASE}/documents/${p}`;
  const priceDoc = (r: Row) => ({
    name: docName(`sets/s1/priceHistory/${r.id}`),
    fields: { createdAt: { timestampValue: r.createdAt }, price: { integerValue: '1000' } },
  });

  const stub = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith('https://oauth2.googleapis.com/')) {
      return Response.json({ access_token: STUB_TOKEN, expires_in: 3600 });
    }
    if (!url.startsWith('https://firestore.googleapis.com/')) {
      outside.push(url);
      throw new Error(`unexpected request: ${url}`);
    }
    const rest = decodeURIComponent(url.slice(url.indexOf('/documents') + '/documents'.length));
    const [pathPart = ''] = rest.split('?');
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    let what: string;
    if (pathPart.endsWith(':runQuery')) {
      const parent = pathPart.slice(1, -':runQuery'.length);
      const id = body.structuredQuery.from[0].collectionId as string;
      what = parent ? `${parent}/${id}` : id;
    } else {
      what = pathPart.slice(1);
    }
    reads.push(what);
    await hook?.(what);
    if (init?.signal?.aborted) throw aborted();

    if (what === `users/${UID}`) {
      return Response.json(
        { error: { status: 'NOT_FOUND', message: 'Not found' } },
        { status: 404 }
      );
    }
    if (what === `userSettings/${UID}`) {
      return Response.json({
        name: docName(what),
        fields: { dealThreshold: { integerValue: '20' } },
      });
    }
    if (what === 'sets') {
      return Response.json([
        {
          document: {
            name: docName('sets/s1'),
            fields: { userId: { stringValue: UID }, name: { stringValue: 'Castle' } },
          },
        },
      ]);
    }
    if (what === 'sets/s1/priceHistory') {
      if (!body) return Response.json({ documents: rows.map(priceDoc) });
      // an append-only read: only the rows after the newest one the last copy holds
      const after = body.structuredQuery.where?.fieldFilter?.value?.timestampValue as
        | string
        | undefined;
      const newer = rows.filter((r) => !after || Date.parse(r.createdAt) > Date.parse(after));
      return Response.json(newer.map((r) => ({ document: priceDoc(r) })));
    }
    if (what === 'plannedLists' || what === 'registries') {
      return Response.json([{ readTime: '2026-12-01T00:00:00Z' }]);
    }
    return Response.json({ error: { status: 'NOT_FOUND', message: 'Not found' } }, { status: 404 });
  }) as typeof fetch;

  /** The service as the kit's host starts it: the kit's check is the job it registers with every(). */
  function start() {
    const log = memoryLogger();
    const ctx = {
      name: 'lt-backup',
      app: 'lego-tracker',
      kind: 'local',
      machine: { id: 'test-machine', name: 'TEST-PC' },
      log,
      signal: new AbortController().signal,
      dataDir: path.join(home, 'data', 'lt-backup'),
      every: (_ms: number, fn: (signal: AbortSignal) => unknown) => {
        job = fn;
      },
      status: vi.fn(),
    } as unknown as ServiceContext;
    const started = startBackup(
      ctx,
      {
        [KEY_VARIABLE]: keyFile,
        [DATABASE_VARIABLE]: DATABASE,
        [UID_VARIABLE]: UID,
        [DIR_VARIABLE]: backups,
      },
      stub
    );
    return { started, log };
  }

  /** The kit's own check at a local time, as the host runs it with its job signal; waits for the run it starts. */
  async function checkAt(when: Date, signal: AbortSignal) {
    vi.setSystemTime(when);
    await job?.(signal);
  }

  const statusFile = () =>
    JSON.parse(
      fs.readFileSync(path.join(home, 'data', 'lt-backup', 'backup-status.json'), 'utf8')
    ) as {
      lastOkDay?: string;
      lastRun?: { outcome: string };
      lastDone?: { outcome: string };
    };

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'lt-backup-stop-'));
    backups = path.join(home, 'backups');
    keyFile = path.join(home, 'key.json');
    fs.writeFileSync(
      keyFile,
      JSON.stringify({
        type: 'service_account',
        project_id: PROJECT,
        client_email: 'backup-stop@example.iam.gserviceaccount.com',
        private_key: privateKey,
      })
    );
    // Solo: the lease names no Firestore, so only the variables do.
    updateSettings(home, (s) => {
      s.lease = 'solo';
    });
    rows = [{ id: 'r1', createdAt: '2026-12-01T04:00:00.000000000Z' }];
    hook = undefined;
    job = undefined;
    reads.length = 0;
    outside.length = 0;
    // The sign-in call is made with the global fetch when the service starts: it stays in the stub.
    vi.stubGlobal('fetch', stub);
    // Only the clock: file writes and the kit's promises run for real.
    vi.useFakeTimers({ toFake: ['Date'] });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    fs.rmSync(home, { recursive: true, force: true });
    expect(outside).toEqual([]);
  });

  it('a run cut off in its reads writes nothing; the next run, after the app opens again, is whole', async () => {
    // Day 1: a whole copy.
    const first = start();
    await checkAt(DAY_1, new AbortController().signal);
    await first.started.stop();
    const day1 = snapshot(backups);
    const state = named(day1, '/state.json')!;
    expect(state).toBeDefined();
    expect(leftovers(day1)).toEqual([]);
    expect(JSON.parse(day1[state]!).collections['sets/s1/priceHistory']).toHaveProperty('r1');
    expect(statusFile()).toMatchObject({ lastOkDay: '2026-12-01', lastRun: { outcome: 'done' } });

    // Day 2: the app's Exit lands in the middle of the reads (a new price row is waiting).
    rows.push({ id: 'r2', createdAt: '2026-12-02T04:00:00.000000000Z' });
    const exit = new AbortController();
    const second = start();
    hook = async (what) => {
      if (what !== 'sets') return;
      // what the host does: the signal first, then stop() on the service
      exit.abort();
      await second.started.stop();
      throw aborted();
    };
    await checkAt(DAY_2, exit.signal);

    const cut = snapshot(backups);
    expect(leftovers(cut)).toEqual([]);
    // the newest copy is untouched, byte for byte
    expect(cut[state]).toBe(day1[state]);
    // today's daily file (made when the account was opened) is whole: the copy before
    const daily = named(cut, '/backup/state-2026-12-02.bak')!;
    expect(daily).toBeDefined();
    expect(cut[daily]).toBe(day1[state]);
    for (const text of Object.values(cut)) expect(() => JSON.parse(text)).not.toThrow();
    // the cut run is not a copy and does not mark the day done
    const status = statusFile();
    expect(status.lastRun?.outcome).not.toBe('done');
    expect(status.lastOkDay).toBe('2026-12-01');
    expect(status.lastDone?.outcome).toBe('done');

    // The app opens again: the host starts the service afresh (no memory of the cut try), and the
    // kit's next check makes the copy at once, with the row the cut run missed.
    hook = undefined;
    const third = start();
    await checkAt(DAY_2_LATER, new AbortController().signal);
    await third.started.stop();
    const next = snapshot(backups);
    expect(leftovers(next)).toEqual([]);
    expect(JSON.parse(next[state]!).collections['sets/s1/priceHistory']).toHaveProperty('r1');
    expect(JSON.parse(next[state]!).collections['sets/s1/priceHistory']).toHaveProperty('r2');
    expect(next[daily]).toBe(day1[state]);
    expect(statusFile()).toMatchObject({ lastOkDay: '2026-12-02', lastRun: { outcome: 'done' } });
  });

  it('a first copy cut off in its reads leaves no file at all; the next run makes it', async () => {
    const exit = new AbortController();
    const first = start();
    hook = (what) => {
      if (what !== 'sets') return;
      exit.abort();
      throw aborted();
    };
    await checkAt(DAY_1, exit.signal);
    await first.started.stop();
    expect(snapshot(backups)).toEqual({});
    expect(statusFile().lastOkDay).toBeUndefined();

    hook = undefined;
    const again = start();
    await checkAt(DAY_1, new AbortController().signal);
    await again.started.stop();
    const files = snapshot(backups);
    expect(leftovers(files)).toEqual([]);
    expect(JSON.parse(files[named(files, '/state.json')!]!).collections.sets).toHaveProperty('s1');
    expect(statusFile()).toMatchObject({ lastOkDay: '2026-12-01', lastRun: { outcome: 'done' } });
  });

  it('a stop that lands after the last read, before the write, drops the copy and writes nothing', async () => {
    const first = start();
    await checkAt(DAY_1, new AbortController().signal);
    await first.started.stop();
    const day1 = snapshot(backups);
    const state = named(day1, '/state.json')!;

    rows.push({ id: 'r2', createdAt: '2026-12-02T04:00:00.000000000Z' });
    const exit = new AbortController();
    const second = start();
    // the last read of a copy is the registries query: the answer comes, then the stop
    hook = (what) => {
      if (what === 'registries') exit.abort();
    };
    await checkAt(DAY_2, exit.signal);
    await second.started.stop();

    const cut = snapshot(backups);
    expect(leftovers(cut)).toEqual([]);
    expect(cut[state]).toBe(day1[state]);
    expect(JSON.parse(cut[state]!).collections['sets/s1/priceHistory']).not.toHaveProperty('r2');
    expect(statusFile().lastOkDay).toBe('2026-12-01');
  });

  it('a stop with nothing running changes nothing on disk', async () => {
    const first = start();
    await checkAt(DAY_1, new AbortController().signal);
    const before = snapshot(backups);
    await first.started.stop();
    await first.started.stop();
    expect(snapshot(backups)).toEqual(before);
  });
});
