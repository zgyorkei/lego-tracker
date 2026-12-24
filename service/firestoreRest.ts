// Firestore's REST API (v1) for Brick Tracker's local service, signed in as the
// service account the desktop-kit lease already uses for this app (its key stays
// in the kit's profile; this module only takes an access token). There is no
// Admin SDK in this repository on purpose: the service reads and writes the
// account's sets with plain HTTP, the way the server already reads a planned
// list. A service account goes through Google Cloud's IAM, which the security
// rules do not apply to, so this code keeps to the documents and shapes the
// app's own clients write.

import { decodeFirestoreFields } from '../lib/server-api.js';
import { isQuotaAnswer, type QuotaMemory } from '../src/lib/quotaReset';
import { DATABASE_ID } from './firestoreTarget';

export const FIRESTORE_URL = 'https://firestore.googleapis.com/v1';

/** A document as read: its fields and its version (updateTime), for a write that must find it unchanged. */
export interface RestDoc {
  id: string;
  data: Record<string, unknown>;
  version: string;
}

/** One write of a commit. */
export interface RestWrite {
  /** e.g. "sets/abc" or "sets/abc/priceHistory/xyz". */
  path: string;
  fields: Record<string, unknown>;
  /** Only these fields are written (an update); without it the document is replaced whole. */
  mask?: string[];
  /** Fields set to the server's time of the commit (serverTimestamp()). */
  serverTime?: string[];
  /** The write lands only if the document does (true) or does not (false) exist, or is still at this version. */
  precondition?: { exists: boolean } | { version: string };
}

export interface FirestoreRest {
  get(path: string): Promise<RestDoc | null>;
  /** The documents of a top-level collection whose fields equal these values, every one. */
  where(collection: string, equals: Record<string, string>): Promise<RestDoc[]>;
  /** All writes or none. False when a precondition did not hold (someone else wrote first). */
  commit(writes: RestWrite[]): Promise<boolean>;
}

export interface FirestoreRestOptions {
  projectId: string;
  databaseId?: string;
  token: () => Promise<string>;
  fetch?: typeof fetch;
  timeoutMs?: number;
  /**
   * What the service remembers of the free quota being used up
   * (LT.FIRESTORE-QUOTA.FIX-8): while it is out no call is sent (a refused call
   * still counts against the quota's own retry limits and fills the log), and a
   * 429 / RESOURCE_EXHAUSTED about the quota sets it. Both throw the
   * FirestoreQuotaError, whose message says when the quota is back.
   */
  quota?: QuotaMemory;
  /**
   * Told how many documents each answered read cost, by the collection read (LT.REFRESH-STRIP.429):
   * a get is one read (found or not), a query one per document it returns and one when it returns
   * none, which is how Firestore bills them. A refused call is not counted. It is how the service
   * says, in its log, what it spent of the free daily reads (service/readMeter.ts).
   */
  onRead?: (collection: string, documents: number) => void;
}

/** A JSON value in Firestore's REST form. Undefined fields of a map are left out, as the SDK leaves them out. */
export function encodeValue(v: unknown): Record<string, unknown> {
  if (v === null || v === undefined) return { nullValue: null };
  if (v instanceof Date) return { timestampValue: v.toISOString() };
  if (typeof v === 'string') return { stringValue: v };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return { nullValue: null };
    return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  }
  if (Array.isArray(v)) return { arrayValue: { values: v.map(encodeValue) } };
  if (typeof v === 'object')
    return { mapValue: { fields: encodeFields(v as Record<string, unknown>) } };
  throw new Error(`A ${typeof v} cannot be written to Firestore`);
}

export function encodeFields(data: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) if (v !== undefined) out[k] = encodeValue(v);
  return out;
}

/** Firestore's answers that mean "the precondition did not hold". */
const CONFLICT = new Set(['ALREADY_EXISTS', 'FAILED_PRECONDITION', 'ABORTED', 'NOT_FOUND']);
const PROJECT_ID = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;

/** A document as the REST API sends it. */
interface RawDoc {
  name?: unknown;
  fields?: unknown;
  updateTime?: unknown;
}

/** A document, query rows, or an error, as answered. */
interface Body extends RawDoc {
  error?: { status?: unknown; message?: unknown };
}

interface Answer {
  status: number;
  json: Body | { document?: RawDoc }[] | undefined;
}

const errorOf = (r: Answer) => {
  const e = Array.isArray(r.json) ? undefined : r.json?.error;
  return {
    status: typeof e?.status === 'string' ? e.status : null,
    message: typeof e?.message === 'string' ? e.message : '',
  };
};

export function createFirestoreRest(o: FirestoreRestOptions): FirestoreRest {
  if (!PROJECT_ID.test(o.projectId)) throw new Error('The Firebase project id is not valid');
  const databaseId = o.databaseId ?? '(default)';
  if (!DATABASE_ID.test(databaseId)) throw new Error('The Firestore database id is not valid');
  const f = o.fetch ?? fetch;
  const timeoutMs = o.timeoutMs ?? 30_000;
  const db = `projects/${o.projectId}/databases/${databaseId}`;
  const segments = (p: string) => p.split('/').map(encodeURIComponent).join('/');
  const base = `${FIRESTORE_URL}/${segments(db)}/documents`;
  const name = (p: string) => `${db}/documents/${p}`;

  const call = async (method: string, url: string, body?: unknown): Promise<Answer> => {
    o.quota?.guard();
    const token = await o.token();
    const res = await f(url, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    let json: Answer['json'];
    try {
      json = (await res.json()) as Answer['json'];
    } catch {
      json = undefined;
    }
    const answer: Answer = { status: res.status, json };
    if (o.quota) {
      const e = errorOf(answer);
      if (isQuotaAnswer(res.status, e.status, e.message)) throw o.quota.markOut();
    }
    return answer;
  };
  // What Firestore said, never the token.
  const refused = (what: string, r: Answer) => {
    const e = errorOf(r);
    const status = e.status ? ` ${e.status}` : '';
    const message = e.message ? `: ${e.message.slice(0, 200)}` : '';
    return new Error(`Firestore refused the ${what} (${r.status}${status}${message})`);
  };
  const docOf = (d: RawDoc): RestDoc => ({
    id: String(d.name).split('/').pop() ?? '',
    data: decodeFirestoreFields(d.fields),
    version: String(d.updateTime),
  });

  return {
    async get(p) {
      const r = await call('GET', `${base}/${segments(p)}`);
      const e = errorOf(r);
      // A missing document is NOT_FOUND; a missing database says "does not exist" and is an error.
      if (r.status === 404 && e.status === 'NOT_FOUND' && !/does not exist/i.test(e.message)) {
        o.onRead?.(p.split('/')[0], 1);
        return null;
      }
      if (
        r.status !== 200 ||
        !r.json ||
        Array.isArray(r.json) ||
        typeof r.json.updateTime !== 'string'
      )
        throw refused('read', r);
      o.onRead?.(p.split('/')[0], 1);
      return docOf(r.json);
    },

    async where(collection, equals) {
      const filters = Object.entries(equals).map(([field, value]) => ({
        fieldFilter: { field: { fieldPath: field }, op: 'EQUAL', value: { stringValue: value } },
      }));
      if (filters.length === 0) throw new Error('A query needs at least one field to match');
      const r = await call('POST', `${base}:runQuery`, {
        structuredQuery: {
          from: [{ collectionId: collection }],
          // Equality filters only: Firestore merges the single-field indexes, no composite index needed.
          where: filters.length === 1 ? filters[0] : { compositeFilter: { op: 'AND', filters } },
        },
      });
      if (r.status !== 200 || !Array.isArray(r.json)) throw refused('query', r);
      const docs = r.json.flatMap((row) => (row?.document ? [docOf(row.document)] : []));
      o.onRead?.(collection, Math.max(1, docs.length));
      return docs;
    },

    async commit(writes) {
      if (writes.length === 0) return true;
      const r = await call('POST', `${base}:commit`, {
        writes: writes.map((w) => ({
          update: { name: name(w.path), fields: encodeFields(w.fields) },
          ...(w.mask ? { updateMask: { fieldPaths: w.mask } } : {}),
          ...(w.serverTime?.length
            ? {
                updateTransforms: w.serverTime.map((fieldPath) => ({
                  fieldPath,
                  setToServerValue: 'REQUEST_TIME',
                })),
              }
            : {}),
          ...(w.precondition
            ? {
                currentDocument:
                  'version' in w.precondition
                    ? { updateTime: w.precondition.version }
                    : { exists: w.precondition.exists },
              }
            : {}),
        })),
      });
      if (r.status === 200) return true;
      const code = errorOf(r).status;
      if (code && CONFLICT.has(code)) return false;
      throw refused('write', r);
    },
  };
}
