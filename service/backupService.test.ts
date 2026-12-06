// The lt-backup service: what it backs up of an account, which account, where,
// and service/backup.mjs in desktop-kit's own service host as a machine runs
// it (registered by its absolute path, switched on, on 127.0.0.1 with a free
// port and a settings folder of its own). Firestore is not set up there (no
// shared lease), so it says so and writes nothing.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  BACKUP_NOT_SET_UP,
  memoryLogger,
  registerService,
  setLeaseApp,
  startServiceHost,
  updateSettings,
  type ServiceHost,
} from 'desktop-kit/service';
import {
  ACCOUNT_DOC,
  BACKUP_AT,
  DATABASE_UNUSABLE,
  DATABASE_VARIABLE,
  DEFAULT_DATABASE_WARNING,
  KEY_UNUSABLE,
  KEY_VARIABLE,
  NOT_SET_UP,
  backupAccount,
  backupDatabase,
  backupFirestore,
  backupRoot,
  backupSpec,
  noFirestoreNote,
} from './backupService';

const UID = 'u1Hq0bS4t2XyZ9aB7cD3eF5gH6iJ';

describe('what lt-backup keeps of an account', () => {
  it("holds the account's sets with their price history, its settings, planned list and registries", () => {
    expect(backupSpec(UID)).toEqual({
      docs: [`users/${UID}`, `userSettings/${UID}`],
      queries: [
        {
          collection: 'sets',
          where: { userId: UID },
          subcollections: [{ id: 'priceHistory', appendOnly: 'createdAt' }],
        },
        { collection: 'plannedLists', where: { userId: UID } },
        { collection: 'registries', where: { userId: UID }, subcollections: ['reservations'] },
      ],
    });
  });

  it('backs up after the 04:00 price refresh', () => {
    expect(BACKUP_AT).toBe('05:00');
  });
});

describe('which account lt-backup backs up', () => {
  const reader = (doc: Record<string, unknown> | null) => {
    const asked: string[] = [];
    return {
      asked,
      get: async (p: string) => {
        asked.push(p);
        return doc;
      },
    };
  };

  it('takes BRICK_TRACKER_UID when it is set, without a read', async () => {
    const r = reader({ uid: 'fromTheApp' });
    expect(await backupAccount(r, { BRICK_TRACKER_UID: ` ${UID} ` })).toBe(UID);
    expect(r.asked).toEqual([]);
  });

  it('else the one the Chrome app named to lt-prices', async () => {
    const r = reader({ uid: UID });
    expect(await backupAccount(r, {})).toBe(UID);
    expect(r.asked).toEqual([ACCOUNT_DOC]);
  });

  it('ignores a BRICK_TRACKER_UID that is not a user id, and says so', async () => {
    const warned: string[] = [];
    const r = reader({ uid: UID });
    expect(await backupAccount(r, { BRICK_TRACKER_UID: '../other' }, (m) => warned.push(m))).toBe(
      UID
    );
    expect(warned).toEqual(['BRICK_TRACKER_UID is not a Firebase user id; it is ignored']);
  });

  it('has none when nobody named one', async () => {
    expect(await backupAccount(reader(null), {})).toBeNull();
    expect(await backupAccount(reader({ uid: 'a/b' }), {})).toBeNull();
  });
});

describe('where lt-backup keeps the backups', () => {
  it("is BRICK_TRACKER_BACKUP_DIR when it is set, else the service's own folder", () => {
    expect(backupRoot({ BRICK_TRACKER_BACKUP_DIR: ' D:\\Backups\\Brick Tracker ' })).toBe(
      'D:\\Backups\\Brick Tracker'
    );
    expect(backupRoot({ BRICK_TRACKER_BACKUP_DIR: '' })).toBeUndefined();
    expect(backupRoot({})).toBeUndefined();
  });
});

describe('the service account key lt-backup reads Firestore with', () => {
  it('comes from the environment variable the user sets on the PC, a path to the key file', () => {
    expect(KEY_VARIABLE).toBe('BRICK_TRACKER_FIRESTORE_KEY_FILE');
  });

  it('says Firestore is not set up, naming the variable, when nothing is set', () => {
    expect(noFirestoreNote({})).toBe(NOT_SET_UP);
    expect(noFirestoreNote({ [KEY_VARIABLE]: '  ' })).toBe(NOT_SET_UP);
    expect(NOT_SET_UP).toContain(KEY_VARIABLE);
  });

  it('says the key cannot be used, naming the variable, when it is set but gives nothing', () => {
    expect(noFirestoreNote({ [KEY_VARIABLE]: 'D:\\keys\\gone.json' })).toBe(KEY_UNUSABLE);
    expect(KEY_UNUSABLE).toContain(KEY_VARIABLE);
    expect(KEY_UNUSABLE).not.toContain('gone.json');
  });
});

describe('which Firestore database lt-backup reads', () => {
  // The live site's named database (a database id is not a secret).
  const NAMED = 'ai-studio-1194a9a5-a224-4199-91a2-12532db60a46';
  const PROJECT = 'gen-lang-client-0093247413';
  let home: string;
  let keyFile: string;
  const ctx = () => ({ app: 'lego-tracker', dataDir: path.join(home, 'data', 'lt-backup') });
  const keyEnv = (more: Record<string, string> = {}) => ({ [KEY_VARIABLE]: keyFile, ...more });
  const warnings = () => {
    const lines: string[] = [];
    return { lines, warn: (m: string) => lines.push(m) };
  };

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'lt-backup-db-'));
    // Only the shape of a key file (never signed with): nothing here is a credential.
    keyFile = path.join(home, 'key.json');
    fs.writeFileSync(
      keyFile,
      JSON.stringify({
        type: 'service_account',
        project_id: PROJECT,
        client_email: 'brick-tracker-service@example.iam.gserviceaccount.com',
        private_key: '-----BEGIN PRIVATE KEY-----\nnot-a-real-key\n-----END PRIVATE KEY-----\n',
      })
    );
    // Solo: the lease names no Firestore for any app.
    updateSettings(home, () => {});
  });

  afterEach(() => {
    fs.rmSync(home, { recursive: true, force: true });
  });

  it('names the database variable the user sets on the PC', () => {
    expect(DATABASE_VARIABLE).toBe('BRICK_TRACKER_FIRESTORE_DATABASE');
  });

  it('is the one BRICK_TRACKER_FIRESTORE_DATABASE names when the key file is used and the lease is solo', () => {
    const w = warnings();
    const target = backupFirestore(ctx(), keyEnv({ [DATABASE_VARIABLE]: ` ${NAMED} ` }), w.warn);
    expect(target).toMatchObject({ projectId: PROJECT, databaseId: NAMED });
    expect(w.lines).toEqual([]);
  });

  it('is the same with no settings file at all (no lease)', () => {
    fs.rmSync(path.join(home, 'service.json'), { force: true });
    const target = backupFirestore(ctx(), keyEnv({ [DATABASE_VARIABLE]: NAMED }));
    expect(target).toMatchObject({ projectId: PROJECT, databaseId: NAMED });
  });

  it('takes a lease entry with no database, using the variable for the database', () => {
    setLeaseApp(home, 'lego-tracker', { projectId: PROJECT, keyFile });
    const target = backupFirestore(ctx(), keyEnv({ [DATABASE_VARIABLE]: NAMED }));
    expect(target).toMatchObject({ projectId: PROJECT, databaseId: NAMED });
  });

  it('is the lease entry own database when it names one, whatever the variable says', () => {
    setLeaseApp(home, 'lego-tracker', {
      projectId: PROJECT,
      keyFile,
      databaseId: 'lease-database',
    });
    const w = warnings();
    const target = backupFirestore(ctx(), keyEnv({ [DATABASE_VARIABLE]: NAMED }), w.warn);
    expect(target).toMatchObject({ databaseId: 'lease-database' });
    // The lease wins even over an id that would be refused: nothing to refuse, nothing to warn about.
    expect(
      backupFirestore(ctx(), keyEnv({ [DATABASE_VARIABLE]: 'NOT valid' }), w.warn)
    ).toMatchObject({ databaseId: 'lease-database' });
    expect(w.lines).toEqual([]);
  });

  it('refuses a variable that is not a database id: nothing is read, and the variable is named', () => {
    for (const bad of [
      'NOT valid',
      'Upper-Case',
      'a/b',
      '../other',
      'ab',
      '-leading',
      'x'.repeat(64),
    ]) {
      const w = warnings();
      expect(backupFirestore(ctx(), keyEnv({ [DATABASE_VARIABLE]: bad }), w.warn)).toBeNull();
      expect(w.lines).toEqual([DATABASE_UNUSABLE]);
    }
    expect(DATABASE_UNUSABLE).toContain(DATABASE_VARIABLE);
    expect(DATABASE_UNUSABLE).not.toContain('a/b');
  });

  it('accepts (default) when the user says so, without a warning', () => {
    const w = warnings();
    const target = backupFirestore(ctx(), keyEnv({ [DATABASE_VARIABLE]: '(default)' }), w.warn);
    expect(target).toMatchObject({ databaseId: '(default)' });
    expect(w.lines).toEqual([]);
  });

  it('keeps (default) without the variable and warns once, naming it', () => {
    const unsets: Record<string, string>[] = [{}, { [DATABASE_VARIABLE]: '   ' }];
    for (const unset of unsets) {
      const w = warnings();
      const target = backupFirestore(ctx(), keyEnv(unset), w.warn);
      expect(target).toMatchObject({ projectId: PROJECT, databaseId: '(default)' });
      expect(w.lines).toEqual([DEFAULT_DATABASE_WARNING]);
    }
    expect(DEFAULT_DATABASE_WARNING).toContain(DATABASE_VARIABLE);
    expect(DEFAULT_DATABASE_WARNING).toContain(KEY_VARIABLE);
  });

  it('leaves the lease key alone: the variable counts only with the key file variable', () => {
    setLeaseApp(home, 'lego-tracker', { projectId: PROJECT, keyFile });
    const w = warnings();
    const env = { [DATABASE_VARIABLE]: NAMED };
    expect(backupFirestore(ctx(), env, w.warn)).toMatchObject({ databaseId: '(default)' });
    expect(w.lines).toEqual([]);
  });

  it('says what is missing, not the database, when the key file gives nothing', () => {
    const w = warnings();
    const env = { [KEY_VARIABLE]: path.join(home, 'gone.json'), [DATABASE_VARIABLE]: NAMED };
    expect(backupFirestore(ctx(), env, w.warn)).toBeNull();
    expect(w.lines).toEqual([KEY_UNUSABLE]);
    const none = warnings();
    expect(backupFirestore(ctx(), { [DATABASE_VARIABLE]: NAMED }, none.warn)).toBeNull();
    expect(none.lines).toEqual([NOT_SET_UP]);
  });

  it('changes nothing else of what the kit found', () => {
    const found = { projectId: 'p-roject', databaseId: '(default)', token: async () => 't' };
    const out = backupDatabase(found, undefined, {
      [KEY_VARIABLE]: 'k',
      [DATABASE_VARIABLE]: NAMED,
    });
    expect(out).toEqual({ ...found, databaseId: NAMED });
    expect(out?.token).toBe(found.token);
    expect(backupDatabase(null, undefined, { [KEY_VARIABLE]: 'k' })).toBeNull();
  });
});

describe('the lt-backup service in the kit host', () => {
  const ORIGIN = 'https://lego-tracker.example';
  const VARIABLES = [
    'BRICK_TRACKER_UID',
    'BRICK_TRACKER_BACKUP_DIR',
    'BRICK_TRACKER_FIRESTORE_KEY_FILE',
    'BRICK_TRACKER_FIRESTORE_DATABASE',
  ] as const;
  const saved = VARIABLES.map((v) => process.env[v]);
  let home: string;
  let host: ServiceHost;
  const log = memoryLogger();

  beforeAll(async () => {
    for (const v of VARIABLES) delete process.env[v];
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'lt-backup-home-'));
    updateSettings(home, (s) => {
      s.origins = [ORIGIN];
    });
    registerService(home, 'lt-backup', {
      module: path.resolve('service/backup.mjs'),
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
      // Before 05:00, so the day's run is not due during the test.
      now: () => new Date('2026-12-01T03:00:00'),
    });
    for (let i = 0; i < 100 && host.stateOf('lt-backup') !== 'running'; i++)
      await new Promise((r) => setTimeout(r, 100));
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

  it('runs on this PC without a lease, as a local service', () => {
    expect(host.stateOf('lt-backup')).toBe('running');
  });

  it('reports its status to the page: not set up, nothing backed up yet', async () => {
    const res = await call('/services/lt-backup/status');
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(await res.json()).toMatchObject({
      configured: false,
      store: null,
      at: '05:00',
      kept: 7,
      running: false,
      lastBackupDay: null,
      lastDone: null,
    });
    expect(log.lines.some((l) => l.includes(NOT_SET_UP))).toBe(true);
  });

  it('says Firestore is not set up when asked to back up now, and writes nothing', async () => {
    const res = await call('/services/lt-backup/run', { method: 'POST' });
    expect(res.status).toBe(202);
    let status: { running?: boolean; lastRun?: { outcome: string; note?: string } } = {};
    for (let i = 0; i < 50; i++) {
      status = await (await call('/services/lt-backup/status')).json();
      if (status.lastRun && !status.running) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    expect(status.lastRun).toMatchObject({ outcome: 'skipped', note: BACKUP_NOT_SET_UP });
    expect(fs.existsSync(path.join(home, 'data', 'lt-backup', 'backup'))).toBe(false);
    expect(await (await call('/services/lt-backup/files')).json()).toEqual([]);
  });

  it('answers no page from another site', async () => {
    const res = await fetch(`${host.url}/services/lt-backup/status`, {
      headers: { Origin: 'https://elsewhere.example' },
    });
    expect(res.status).toBe(403);
  });
});
