import { describe, expect, it, vi } from 'vitest';
import { createQuotaMemory } from '../src/lib/quotaReset';
import { createFirestoreRest, FIRESTORE_URL } from './firestoreRest';
import { createReadMeter } from './readMeter';

describe("the lt-prices service's own count of what it read", () => {
  it('counts documents by collection, the most first, and says so in one sentence', () => {
    const now = new Date('2026-12-24T10:00:00.000Z');
    const m = createReadMeter(() => now);
    m.add('refreshRequests', 1);
    m.add('sets', 100);
    m.add('refreshRequests', 1);
    m.add('userSettings', 1);
    expect(m.tally()).toEqual({
      since: now.toISOString(),
      total: 103,
      by: [
        { collection: 'sets', documents: 100 },
        { collection: 'refreshRequests', documents: 2 },
        { collection: 'userSettings', documents: 1 },
      ],
    });
    expect(m.line()).toBe(
      `this service has read 103 documents since ${now.toISOString()} (sets 100, refreshRequests 2, userSettings 1)`
    );
  });

  it('names four collections and counts the rest as other, with thousands grouped', () => {
    const m = createReadMeter(() => new Date('2026-12-24T10:00:00.000Z'));
    m.add('a', 5000);
    m.add('b', 400);
    m.add('c', 30);
    m.add('d', 4);
    m.add('e', 2);
    m.add('f', 1);
    expect(m.line()).toMatch(/read 5,437 documents .*\(a 5,000, b 400, c 30, d 4, other 3\)$/);
  });

  it('ignores a count that is not a read, and says nothing was read when nothing was', () => {
    const m = createReadMeter(() => new Date('2026-12-24T10:00:00.000Z'));
    expect(m.line()).toMatch(/has read nothing since/);
    m.add('sets', 0);
    m.add('sets', -3);
    m.add('sets', Number.NaN);
    expect(m.tally().total).toBe(0);
  });

  it('starts again at the quota reset (midnight in Los Angeles, 08:00 UTC in winter)', () => {
    let t = new Date('2026-12-24T07:30:00.000Z');
    const m = createReadMeter(() => t);
    m.add('sets', 100);
    expect(m.tally().total).toBe(100);
    t = new Date('2026-12-24T08:01:00.000Z');
    expect(m.tally().total).toBe(0);
    expect(m.tally().since).toBe('2026-12-24T08:00:00.000Z');
    m.add('refreshRequests', 3);
    expect(m.tally().total).toBe(3);
    t = new Date('2026-12-25T07:59:00.000Z');
    expect(m.tally().total).toBe(3);
  });
});

describe('the REST client reports what each answered read cost', () => {
  const DOCS = `${FIRESTORE_URL}/projects/my-project/databases/(default)/documents`;
  const answers = (list: { status: number; body: unknown }[]) =>
    vi.fn(async (_url: string | URL | Request) => {
      const a = list.shift() ?? { status: 500, body: {} };
      return new Response(JSON.stringify(a.body), { status: a.status });
    }) as unknown as typeof fetch;
  const doc = (id: string) => ({
    document: {
      name: `projects/my-project/databases/(default)/documents/sets/${id}`,
      fields: { userId: { stringValue: 'u1' } },
      updateTime: 't',
    },
  });

  it('counts a get as one read, found or missing, and a query as one per document or one when empty', async () => {
    const onRead = vi.fn();
    const f = answers([
      {
        status: 200,
        body: { name: `${DOCS}/sets/a`, fields: {}, updateTime: 't' },
      },
      { status: 404, body: { error: { status: 'NOT_FOUND', message: 'Document not found' } } },
      { status: 200, body: [doc('a'), doc('b'), doc('c'), { readTime: 't' }] },
      { status: 200, body: [{ readTime: 't' }] },
    ]);
    const db = createFirestoreRest({
      projectId: 'my-project',
      token: async () => 'tok',
      fetch: f,
      onRead,
    });
    await db.get('sets/a');
    await db.get('localService/lego-tracker');
    await db.where('sets', { userId: 'u1' });
    await db.where('refreshRequests', { userId: 'u1', status: 'pending' });
    expect(onRead.mock.calls).toEqual([
      ['sets', 1],
      ['localService', 1],
      ['sets', 3],
      ['refreshRequests', 1],
    ]);
  });

  it('counts nothing for a call that was refused, by the quota or otherwise', async () => {
    const onRead = vi.fn();
    const quota = createQuotaMemory({ now: () => new Date('2026-12-24T10:00:00.000Z') });
    const f = answers([
      {
        status: 429,
        body: { error: { status: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded' } },
      },
      { status: 500, body: {} },
    ]);
    const db = createFirestoreRest({
      projectId: 'my-project',
      token: async () => 'tok',
      fetch: f,
      quota,
      onRead,
    });
    await expect(db.where('sets', { userId: 'u1' })).rejects.toThrow(/quota/i);
    // The quota is out now: nothing is even sent.
    await expect(db.get('sets/a')).rejects.toThrow(/quota/i);
    expect(onRead).not.toHaveBeenCalled();
    const other = createFirestoreRest({
      projectId: 'my-project',
      token: async () => 'tok',
      fetch: answers([{ status: 500, body: {} }]),
      onRead,
    });
    await expect(other.get('sets/a')).rejects.toThrow();
    expect(onRead).not.toHaveBeenCalled();
  });
});
