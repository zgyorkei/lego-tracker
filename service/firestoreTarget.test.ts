// The one resolver lt-prices and lt-backup find the app's Firestore with
// (service/firestoreTarget.ts): the key file variable, else the shared lease's
// entry, the project, the database, and what each refusal says. Every key here
// is made up for the test (an RSA key generated on the spot, written to a
// temporary folder and deleted), signing only against a stub of Google's token
// endpoint; nothing reaches Google or Firestore and no real key file is read.

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setLeaseApp, updateSettings } from 'desktop-kit/service';
import { createFirestoreRest } from './firestoreRest';
import {
  DATABASE_VARIABLE,
  KEY_VARIABLE,
  isDatabaseId,
  leaseEntry,
  noFirestoreNote,
  resolveFirestoreTarget,
  settleDatabase,
  type FirestoreTarget,
  type TargetMessages,
} from './firestoreTarget';
import { BACKUP_MESSAGES } from './backupService';
import { PRICES_MESSAGES } from './pricesService';

const APP = 'lego-tracker';
const KEY_PROJECT = 'key-project-12345';
const LEASE_PROJECT = 'lease-project-67890';
const NAMED = 'named-database-1';
const KEY_EMAIL = 'from-the-variable@example.iam.gserviceaccount.com';
const LEASE_EMAIL = 'from-the-lease@example.iam.gserviceaccount.com';

// The stub token endpoint answers with a value built at run time, so no literal
// credential sits in the file; no test reads it, only that a token came back.
const stubTokenFor = (n: number) => ['placeholder', 'value', String(n)].join('-');

// Words of the test's own, so a wrong choice of message shows up as a wrong string.
const WORDS: TargetMessages = {
  notSetUp: 'WORDS: not set up',
  keyUnusable: 'WORDS: key unusable',
  defaultDatabase: 'WORDS: default database',
  databaseUnusable: 'WORDS: database unusable',
};

// One generated RSA key signs every fixture's assertion; which key file was used
// shows in the assertion's issuer (the file's client_email), never in the key.
const { privateKey } = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});

const keyJson = (email: string, project?: string) =>
  JSON.stringify({
    type: 'service_account',
    ...(project ? { project_id: project } : {}),
    client_email: email,
    private_key: privateKey,
  });

/** A stub of Google's token endpoint and Firestore: what was asked, and who signed. */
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
      return Response.json({ access_token: stubTokenFor(issuers.length), expires_in: 3600 });
    }
    return Response.json(
      { error: { status: 'NOT_FOUND', message: 'Document not found' } },
      { status: 404 }
    );
  }) as typeof fetch;
  return { impl, urls, issuers };
}

describe('the Firestore resolver of the local services', () => {
  let home: string;
  let keyFile: string;
  let leaseKeyFile: string;
  const ctx = () => ({ app: APP, dataDir: path.join(home, 'data', 'lt-prices') });
  const keyEnv = (more: Record<string, string> = {}) => ({ [KEY_VARIABLE]: keyFile, ...more });
  const warnings = () => {
    const lines: string[] = [];
    return { lines, warn: (m: string) => lines.push(m) };
  };

  /** The target's Firestore as lt-prices opens it: one read, to see which project and database it asks and who signed. */
  async function readThrough(target: FirestoreTarget | null, stub: ReturnType<typeof stubFetch>) {
    expect(target).not.toBeNull();
    const store = createFirestoreRest({
      projectId: target!.projectId,
      databaseId: target!.databaseId,
      token: target!.token,
      fetch: stub.impl,
    });
    await store.get('localService/lego-tracker');
    return stub.urls.find((u) => u.includes('firestore.googleapis.com')) ?? '';
  }

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'lt-target-'));
    keyFile = path.join(home, 'key.json');
    fs.writeFileSync(keyFile, keyJson(KEY_EMAIL, KEY_PROJECT));
    leaseKeyFile = path.join(home, 'lease-key.json');
    fs.writeFileSync(leaseKeyFile, keyJson(LEASE_EMAIL, LEASE_PROJECT));
    // Solo: the lease names no Firestore for any app, so only the variables can name one.
    updateSettings(home, (s) => {
      s.lease = 'solo';
    });
  });

  afterEach(() => {
    fs.rmSync(home, { recursive: true, force: true });
  });

  describe('on a PC whose lease is solo (the key file variable is the only way)', () => {
    it('reads the key file project, with the key file signing in', async () => {
      const stub = stubFetch();
      const w = warnings();
      const target = resolveFirestoreTarget(
        ctx(),
        WORDS,
        keyEnv({ [DATABASE_VARIABLE]: NAMED }),
        w.warn,
        { fetch: stub.impl }
      );
      expect(target).toMatchObject({ projectId: KEY_PROJECT, databaseId: NAMED });
      const url = await readThrough(target, stub);
      expect(url).toBe(
        `https://firestore.googleapis.com/v1/projects/${KEY_PROJECT}/databases/${NAMED}/documents/localService/lego-tracker`
      );
      expect(stub.issuers).toEqual([KEY_EMAIL]);
      expect(w.lines).toEqual([]);
    });

    it('is the same with no settings file at all', async () => {
      fs.rmSync(path.join(home, 'service.json'), { force: true });
      const stub = stubFetch();
      const target = resolveFirestoreTarget(
        ctx(),
        WORDS,
        keyEnv({ [DATABASE_VARIABLE]: NAMED }),
        undefined,
        {
          fetch: stub.impl,
        }
      );
      expect(target).toMatchObject({ projectId: KEY_PROJECT, databaseId: NAMED });
    });

    it('is the same when the settings file cannot be read', () => {
      fs.writeFileSync(path.join(home, 'service.json'), '{ not json');
      const target = resolveFirestoreTarget(ctx(), WORDS, keyEnv({ [DATABASE_VARIABLE]: NAMED }));
      expect(target).toMatchObject({ projectId: KEY_PROJECT, databaseId: NAMED });
    });

    it('reads (default) with one warning when no database is named', async () => {
      const stub = stubFetch();
      const w = warnings();
      const target = resolveFirestoreTarget(ctx(), WORDS, keyEnv(), w.warn, { fetch: stub.impl });
      expect(target).toMatchObject({ projectId: KEY_PROJECT, databaseId: '(default)' });
      expect(await readThrough(target, stub)).toContain('/databases/(default)/documents/');
      expect(w.lines).toEqual([WORDS.defaultDatabase]);
    });
  });

  describe('with an entry for the app in the shared lease', () => {
    it('uses the lease entry alone when the key file variable is not set', async () => {
      setLeaseApp(home, APP, {
        projectId: LEASE_PROJECT,
        keyFile: leaseKeyFile,
        databaseId: 'lease-db',
      });
      const stub = stubFetch();
      const w = warnings();
      const target = resolveFirestoreTarget(ctx(), WORDS, {}, w.warn, { fetch: stub.impl });
      expect(target).toMatchObject({ projectId: LEASE_PROJECT, databaseId: 'lease-db' });
      await readThrough(target, stub);
      expect(stub.issuers).toEqual([LEASE_EMAIL]);
      expect(w.lines).toEqual([]);
    });

    it('lets the key file variable win: its key signs, whatever key the lease names', async () => {
      setLeaseApp(home, APP, {
        projectId: LEASE_PROJECT,
        keyFile: leaseKeyFile,
        databaseId: 'lease-db',
      });
      const stub = stubFetch();
      const target = resolveFirestoreTarget(ctx(), WORDS, keyEnv(), undefined, {
        fetch: stub.impl,
      });
      await readThrough(target, stub);
      expect(stub.issuers).toEqual([KEY_EMAIL]);
    });

    it('takes the lease entry project and database over the key file own project and the variable', async () => {
      setLeaseApp(home, APP, {
        projectId: LEASE_PROJECT,
        keyFile: leaseKeyFile,
        databaseId: 'lease-db',
      });
      const stub = stubFetch();
      const w = warnings();
      const target = resolveFirestoreTarget(
        ctx(),
        WORDS,
        keyEnv({ [DATABASE_VARIABLE]: NAMED }),
        w.warn,
        { fetch: stub.impl }
      );
      expect(target).toMatchObject({ projectId: LEASE_PROJECT, databaseId: 'lease-db' });
      expect(await readThrough(target, stub)).toContain(
        `/projects/${LEASE_PROJECT}/databases/lease-db/documents/`
      );
      // The lease wins even over an id that would be refused: nothing to refuse, nothing to warn about.
      expect(
        resolveFirestoreTarget(ctx(), WORDS, keyEnv({ [DATABASE_VARIABLE]: 'NOT valid' }), w.warn)
      ).toMatchObject({ databaseId: 'lease-db' });
      expect(w.lines).toEqual([]);
    });

    it('takes the database variable when the lease entry names none', async () => {
      setLeaseApp(home, APP, { projectId: LEASE_PROJECT, keyFile: leaseKeyFile });
      const stub = stubFetch();
      const target = resolveFirestoreTarget(
        ctx(),
        WORDS,
        keyEnv({ [DATABASE_VARIABLE]: ` ${NAMED} ` }),
        undefined,
        { fetch: stub.impl }
      );
      expect(target).toMatchObject({ projectId: LEASE_PROJECT, databaseId: NAMED });
      expect(await readThrough(target, stub)).toContain(`/databases/${NAMED}/documents/`);
    });

    it('leaves the lease own database alone: the variable counts only with the key file variable', () => {
      setLeaseApp(home, APP, { projectId: LEASE_PROJECT, keyFile: leaseKeyFile });
      const w = warnings();
      const target = resolveFirestoreTarget(ctx(), WORDS, { [DATABASE_VARIABLE]: NAMED }, w.warn);
      expect(target).toMatchObject({ projectId: LEASE_PROJECT, databaseId: '(default)' });
      expect(w.lines).toEqual([]);
    });

    it('does not use another app entry', () => {
      setLeaseApp(home, 'brickbudget', { projectId: LEASE_PROJECT, keyFile: leaseKeyFile });
      const w = warnings();
      expect(resolveFirestoreTarget(ctx(), WORDS, {}, w.warn)).toBeNull();
      expect(w.lines).toEqual([WORDS.notSetUp]);
    });
  });

  describe('refusals', () => {
    it('says "not set up" when neither route is set, on any lease setting', () => {
      for (const lease of ['solo', 'none'] as const) {
        updateSettings(home, (s) => {
          s.lease = lease;
        });
        const w = warnings();
        expect(resolveFirestoreTarget(ctx(), WORDS, {}, w.warn)).toBeNull();
        expect(
          resolveFirestoreTarget(
            ctx(),
            WORDS,
            { [KEY_VARIABLE]: '   ', [DATABASE_VARIABLE]: NAMED },
            w.warn
          )
        ).toBeNull();
        expect(w.lines).toEqual([WORDS.notSetUp, WORDS.notSetUp]);
      }
    });

    it('says the key cannot be used when the variable names no usable key file (and the lease has no entry)', () => {
      const unusable: Record<string, string> = {
        gone: path.join(home, 'gone.json'),
        relative: 'key.json',
        notJson: path.join(home, 'not-json.json'),
        notAKey: path.join(home, 'not-a-key.json'),
        noProject: path.join(home, 'no-project.json'),
      };
      fs.writeFileSync(unusable.notJson, '{ nope');
      fs.writeFileSync(unusable.notAKey, JSON.stringify({ type: 'authorized_user' }));
      fs.writeFileSync(unusable.noProject, keyJson(KEY_EMAIL));
      for (const bad of Object.values(unusable)) {
        const w = warnings();
        expect(
          resolveFirestoreTarget(
            ctx(),
            WORDS,
            { [KEY_VARIABLE]: bad, [DATABASE_VARIABLE]: NAMED },
            w.warn
          )
        ).toBeNull();
        expect(w.lines).toEqual([WORDS.keyUnusable]);
      }
    });

    it('refuses a database variable that is not a database id: nothing is read, nothing is guessed', () => {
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
        expect(
          resolveFirestoreTarget(ctx(), WORDS, keyEnv({ [DATABASE_VARIABLE]: bad }), w.warn)
        ).toBeNull();
        expect(w.lines).toEqual([WORDS.databaseUnusable]);
      }
    });

    it('accepts (default) when the user says so, without a warning', () => {
      const w = warnings();
      const target = resolveFirestoreTarget(
        ctx(),
        WORDS,
        keyEnv({ [DATABASE_VARIABLE]: '(default)' }),
        w.warn
      );
      expect(target).toMatchObject({ projectId: KEY_PROJECT, databaseId: '(default)' });
      expect(w.lines).toEqual([]);
    });

    it('fails the sign-in in words that name the variable and leave out the path, when a lease entry exists but the variable is unusable', async () => {
      setLeaseApp(home, APP, { projectId: LEASE_PROJECT, keyFile: leaseKeyFile });
      const gone = path.join(home, 'gone.json');
      const stub = stubFetch();
      const target = resolveFirestoreTarget(ctx(), WORDS, { [KEY_VARIABLE]: gone }, undefined, {
        fetch: stub.impl,
      });
      expect(target).toMatchObject({ projectId: LEASE_PROJECT });
      const failure = await target!.token().then(
        () => '',
        (e: Error) => e.message
      );
      expect(failure).toContain(KEY_VARIABLE);
      expect(failure).not.toContain(gone);
      expect(failure).not.toContain(home);
      // No request left the PC for a key that could not be read.
      expect(stub.urls).toEqual([]);
    });
  });

  it('settles a database on what the kit found, changing nothing else', () => {
    const found: FirestoreTarget = {
      projectId: 'p-roject',
      databaseId: '(default)',
      token: async () => 't',
    };
    const out = settleDatabase(found, undefined, WORDS, {
      [KEY_VARIABLE]: 'k',
      [DATABASE_VARIABLE]: NAMED,
    });
    expect(out).toEqual({ ...found, databaseId: NAMED });
    expect(out?.token).toBe(found.token);
    expect(settleDatabase(null, undefined, WORDS, { [KEY_VARIABLE]: 'k' })).toBeNull();
    expect(settleDatabase(found, 'lease-db', WORDS, { [KEY_VARIABLE]: 'k' })).toBe(found);
    expect(settleDatabase(found, undefined, WORDS, {})).toBe(found);
  });

  it('picks the message by whether the key file variable is set', () => {
    expect(noFirestoreNote(WORDS, {})).toBe(WORDS.notSetUp);
    expect(noFirestoreNote(WORDS, { [KEY_VARIABLE]: '  ' })).toBe(WORDS.notSetUp);
    expect(noFirestoreNote(WORDS, { [KEY_VARIABLE]: 'D:\\keys\\gone.json' })).toBe(
      WORDS.keyUnusable
    );
  });

  it('knows a database id by Firestore own rule', () => {
    expect(isDatabaseId('(default)')).toBe(true);
    expect(isDatabaseId(NAMED)).toBe(true);
    expect(isDatabaseId('Nope')).toBe(false);
    expect(isDatabaseId(undefined)).toBe(false);
  });

  it('reads the lease entry only from a shared lease', () => {
    expect(leaseEntry(home, APP)).toBeNull();
    setLeaseApp(home, APP, { projectId: LEASE_PROJECT, keyFile: leaseKeyFile });
    expect(leaseEntry(home, APP)).toMatchObject({ projectId: LEASE_PROJECT });
    expect(leaseEntry(home, 'other-app')).toBeNull();
    updateSettings(home, (s) => {
      s.lease = 'solo';
    });
    expect(leaseEntry(home, APP)).toBeNull();
  });
});

describe('what each service says when it has no way to Firestore', () => {
  const KEY = 'BRICK_TRACKER_FIRESTORE_KEY_FILE';
  const DATABASE = 'BRICK_TRACKER_FIRESTORE_DATABASE';

  it("keeps lt-backup's four messages as they were, word for word", () => {
    expect(BACKUP_MESSAGES.notSetUp).toBe(
      "Firestore is not set up for lego-tracker in this PC's service: set BRICK_TRACKER_FIRESTORE_KEY_FILE to the path of the service account key file, or add the app to the shared lease (desktop-kit-service lease app add lego-tracker ...)"
    );
    expect(BACKUP_MESSAGES.keyUnusable).toBe(
      'BRICK_TRACKER_FIRESTORE_KEY_FILE is set, but it does not name a service account key file with a project_id (and the lease has no entry for lego-tracker): nothing is backed up'
    );
    expect(BACKUP_MESSAGES.defaultDatabase).toBe(
      "BRICK_TRACKER_FIRESTORE_KEY_FILE is used and the lease names no Firestore database for lego-tracker, so the backup reads the (default) database. If Brick Tracker keeps its data in a named database, set BRICK_TRACKER_FIRESTORE_DATABASE to its id (the website's VITE_FIREBASE_DATABASE_ID)"
    );
    expect(BACKUP_MESSAGES.databaseUnusable).toBe(
      `BRICK_TRACKER_FIRESTORE_DATABASE is set, but it is not a Firestore database id ("(default)" or a name of lower case letters, digits and '-'): nothing is backed up`
    );
  });

  it('has lt-prices name both routes when nothing is set up', () => {
    const text = PRICES_MESSAGES.notSetUp;
    expect(text).toContain(KEY);
    expect(text).toContain(DATABASE);
    expect(text).toContain(
      'desktop-kit-service lease app add lego-tracker <key.json> [--database <id>]'
    );
    expect(text).toContain('shared lease');
    expect(text).toContain("this PC's service");
  });

  it("has lt-prices say 'no prices are refreshed' where the backup says 'nothing is backed up'", () => {
    expect(PRICES_MESSAGES.keyUnusable).toBe(
      BACKUP_MESSAGES.keyUnusable.replace('nothing is backed up', 'no prices are refreshed')
    );
    expect(PRICES_MESSAGES.databaseUnusable).toBe(
      BACKUP_MESSAGES.databaseUnusable.replace('nothing is backed up', 'no prices are refreshed')
    );
    expect(PRICES_MESSAGES.defaultDatabase).toBe(
      BACKUP_MESSAGES.defaultDatabase.replace('the backup reads', 'the price refresh reads')
    );
    expect(PRICES_MESSAGES.keyUnusable).not.toContain('backed up');
    expect(PRICES_MESSAGES.databaseUnusable).not.toContain('backed up');
  });

  it('never quotes a key file path', () => {
    for (const messages of [BACKUP_MESSAGES, PRICES_MESSAGES]) {
      for (const text of Object.values(messages)) expect(text).not.toMatch(/[A-Za-z]:\\/);
    }
  });
});
