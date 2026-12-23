import { describe, expect, it, vi } from 'vitest';
import { createQuotaMemory, isFirestoreQuotaError } from '../src/lib/quotaReset';
import { createFirestoreRest, encodeValue, FIRESTORE_URL } from './firestoreRest';

const TOKEN = 'ya29.secret-token';

function fakeFetch(answers: { status: number; body: unknown }[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const f = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    const a = answers.shift() ?? { status: 500, body: {} };
    return new Response(JSON.stringify(a.body), { status: a.status });
  });
  return { f: f as unknown as typeof fetch, calls };
}

const client = (f: typeof fetch) =>
  createFirestoreRest({ projectId: 'my-project', token: async () => TOKEN, fetch: f });

const DOCS = `${FIRESTORE_URL}/projects/my-project/databases/(default)/documents`;

describe("the local service's Firestore REST client", () => {
  it('encodes values as Firestore does', () => {
    expect(encodeValue(3)).toEqual({ integerValue: '3' });
    expect(encodeValue(2.5)).toEqual({ doubleValue: 2.5 });
    expect(encodeValue(null)).toEqual({ nullValue: null });
    expect(encodeValue(['a'])).toEqual({ arrayValue: { values: [{ stringValue: 'a' }] } });
    expect(encodeValue({ a: true, b: undefined })).toEqual({
      mapValue: { fields: { a: { booleanValue: true } } },
    });
  });

  it('reads a document with its version, and a missing one as null', async () => {
    const { f, calls } = fakeFetch([
      {
        status: 200,
        body: {
          name: 'projects/my-project/databases/(default)/documents/sets/abc',
          fields: { name: { stringValue: 'Castle' }, n: { integerValue: '7' } },
          updateTime: '2026-12-01T04:00:00.000001Z',
        },
      },
      { status: 404, body: { error: { status: 'NOT_FOUND', message: 'Document not found' } } },
    ]);
    const db = client(f);
    expect(await db.get('sets/abc')).toEqual({
      id: 'abc',
      data: { name: 'Castle', n: 7 },
      version: '2026-12-01T04:00:00.000001Z',
    });
    expect(await db.get('sets/gone')).toBeNull();
    expect(calls[0].url).toBe(`${DOCS}/sets/abc`);
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe(`Bearer ${TOKEN}`);
  });

  it('treats a missing database as an error, not a missing document', async () => {
    const { f } = fakeFetch([
      {
        status: 404,
        body: { error: { status: 'NOT_FOUND', message: 'The database (default) does not exist' } },
      },
    ]);
    await expect(client(f).get('sets/abc')).rejects.toThrow(/does not exist/);
  });

  it('queries a collection by one field', async () => {
    const { f, calls } = fakeFetch([
      {
        status: 200,
        body: [
          {
            document: {
              name: 'projects/my-project/databases/(default)/documents/sets/a',
              fields: { userId: { stringValue: 'u1' } },
              updateTime: 't1',
            },
          },
          { readTime: 't2' },
        ],
      },
    ]);
    const rows = await client(f).where('sets', { userId: 'u1' });
    expect(rows).toEqual([{ id: 'a', data: { userId: 'u1' }, version: 't1' }]);
    expect(calls[0].url).toBe(`${DOCS}:runQuery`);
    expect(JSON.parse(String(calls[0].init.body))).toEqual({
      structuredQuery: {
        from: [{ collectionId: 'sets' }],
        where: {
          fieldFilter: {
            field: { fieldPath: 'userId' },
            op: 'EQUAL',
            value: { stringValue: 'u1' },
          },
        },
      },
    });
  });

  it('queries by several fields at once, all of them equal', async () => {
    const { f, calls } = fakeFetch([{ status: 200, body: [{ readTime: 't' }] }]);
    expect(await client(f).where('refreshRequests', { userId: 'u1', status: 'pending' })).toEqual(
      []
    );
    const equal = (field: string, value: string) => ({
      fieldFilter: { field: { fieldPath: field }, op: 'EQUAL', value: { stringValue: value } },
    });
    expect(JSON.parse(String(calls[0].init.body)).structuredQuery.where).toEqual({
      compositeFilter: { op: 'AND', filters: [equal('userId', 'u1'), equal('status', 'pending')] },
    });
    await expect(client(f).where('sets', {})).rejects.toThrow(/at least one/);
  });

  it('commits masks, server times and preconditions in one request', async () => {
    const { f, calls } = fakeFetch([{ status: 200, body: { writeResults: [] } }]);
    const ok = await client(f).commit([
      {
        path: 'sets/a',
        fields: { marketPrices: { x: 1 } },
        mask: ['marketPrices', 'updatedAt'],
        serverTime: ['updatedAt'],
        precondition: { exists: true },
      },
      { path: 'refreshRequests/r', fields: { status: 'running' }, precondition: { version: 'v1' } },
    ]);
    expect(ok).toBe(true);
    const body = JSON.parse(String(calls[0].init.body));
    expect(body.writes[0]).toEqual({
      update: {
        name: 'projects/my-project/databases/(default)/documents/sets/a',
        fields: { marketPrices: { mapValue: { fields: { x: { integerValue: '1' } } } } },
      },
      updateMask: { fieldPaths: ['marketPrices', 'updatedAt'] },
      updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
      currentDocument: { exists: true },
    });
    expect(body.writes[1].currentDocument).toEqual({ updateTime: 'v1' });
  });

  it('answers false when another writer came first', async () => {
    const { f } = fakeFetch([
      { status: 409, body: { error: { status: 'ALREADY_EXISTS', message: 'exists' } } },
      { status: 400, body: { error: { status: 'FAILED_PRECONDITION', message: 'changed' } } },
    ]);
    const db = client(f);
    expect(await db.commit([{ path: 'a/b', fields: {}, precondition: { exists: false } }])).toBe(
      false
    );
    expect(await db.commit([{ path: 'a/b', fields: {}, precondition: { version: 'v' } }])).toBe(
      false
    );
  });

  it('says what Firestore refused, never the token', async () => {
    const { f } = fakeFetch([
      {
        status: 403,
        body: { error: { status: 'PERMISSION_DENIED', message: 'Missing permissions' } },
      },
    ]);
    const err = (await client(f)
      .commit([{ path: 'a/b', fields: {} }])
      .catch((e: unknown) => e)) as Error;
    expect(err.message).toMatch(/PERMISSION_DENIED/);
    expect(err.message).not.toContain(TOKEN);
  });

  it('refuses a project or database id that is not one', () => {
    const token = async () => TOKEN;
    expect(() => createFirestoreRest({ projectId: '../x', token })).toThrow();
    expect(() =>
      createFirestoreRest({ projectId: 'my-project', databaseId: 'a/b', token })
    ).toThrow();
  });

  describe('the free quota used up (LT.FIRESTORE-QUOTA.FIX-8)', () => {
    const QUOTA_BODY = {
      error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded.' },
    };

    function withQuota(answers: { status: number; body: unknown }[]) {
      let t = new Date('2026-12-01T03:00:00Z');
      const quota = createQuotaMemory({
        now: () => t,
        locale: 'en-GB',
        timeZone: 'Europe/Budapest',
      });
      const { f, calls } = fakeFetch(answers);
      const db = createFirestoreRest({
        projectId: 'my-project',
        token: async () => TOKEN,
        fetch: f,
        quota,
      });
      return { db, quota, calls, at: (s: string) => void (t = new Date(s)) };
    }

    it('marks the quota out on a 429 and throws the plain sentence, not the raw refusal', async () => {
      const { db, quota } = withQuota([{ status: 429, body: QUOTA_BODY }]);
      const err = (await db.get('sets/abc').catch((e: unknown) => e)) as Error;
      expect(isFirestoreQuotaError(err)).toBe(true);
      expect(err.message).toBe('Firebase quota used up, resumes about 09:02');
      expect(err.message).not.toContain(TOKEN);
      expect(quota.out()).not.toBeNull();
    });

    it('sends nothing at all while it is out, for a read, a query or a commit', async () => {
      const { db, calls } = withQuota([{ status: 429, body: QUOTA_BODY }]);
      await db.get('sets/abc').catch(() => {});
      expect(calls).toHaveLength(1);
      await expect(db.get('sets/abc')).rejects.toThrow(/quota used up/);
      await expect(db.where('sets', { userId: 'u' })).rejects.toThrow(/quota used up/);
      await expect(db.commit([{ path: 'a/b', fields: {} }])).rejects.toThrow(/quota used up/);
      expect(calls).toHaveLength(1);
    });

    it('asks again after the reset', async () => {
      const { db, calls, at, quota } = withQuota([
        { status: 429, body: QUOTA_BODY },
        { status: 404, body: { error: { status: 'NOT_FOUND', message: 'Document not found' } } },
      ]);
      await db.get('sets/abc').catch(() => {});
      at('2026-12-01T08:03:00Z');
      expect(await db.get('sets/abc')).toBeNull();
      expect(calls).toHaveLength(2);
      expect(quota.out()).toBeNull();
    });

    it('answers a 429 from a query with no JSON error object as the quota too', async () => {
      const { db, quota } = withQuota([{ status: 429, body: [{ error: { message: 'x' } }] }]);
      await expect(db.where('sets', { userId: 'u' })).rejects.toThrow(/quota used up/);
      expect(quota.out()).not.toBeNull();
    });

    it('leaves a RESOURCE_EXHAUSTED that is not about the quota as an ordinary refusal', async () => {
      const { db, quota } = withQuota([
        {
          status: 429,
          body: {
            error: { status: 'RESOURCE_EXHAUSTED', message: 'Too many requests on this document.' },
          },
        },
      ]);
      const err = (await db
        .commit([{ path: 'a/b', fields: {} }])
        .catch((e: unknown) => e)) as Error;
      expect(isFirestoreQuotaError(err)).toBe(false);
      expect(err.message).toMatch(/RESOURCE_EXHAUSTED/);
      expect(quota.out()).toBeNull();
    });

    it('does not touch the other refusals', async () => {
      const { db, quota } = withQuota([
        { status: 403, body: { error: { status: 'PERMISSION_DENIED', message: 'No' } } },
      ]);
      await expect(db.get('sets/abc')).rejects.toThrow(/PERMISSION_DENIED/);
      expect(quota.out()).toBeNull();
    });

    it('works as before without a memory', async () => {
      const { f } = fakeFetch([{ status: 429, body: QUOTA_BODY }]);
      const err = (await client(f)
        .get('sets/abc')
        .catch((e: unknown) => e)) as Error;
      expect(isFirestoreQuotaError(err)).toBe(false);
      expect(err.message).toMatch(/Firestore refused the read \(429/);
    });
  });
});
