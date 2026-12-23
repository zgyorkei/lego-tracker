import { describe, expect, it, vi } from 'vitest';

type LogParams = { level: string; message: string; args: unknown[]; type: string };
const app = vi.hoisted(() => ({ onLog: vi.fn() }));
vi.mock('firebase/app', () => app);

const { isQuotaBackoffLog, missingDatabaseIn, onMissingDatabase } = await import('./firestoreLog');

// What Firestore 12.12 logs when the database does not exist, as Firebase's
// logger hands it to an onLog handler.
const WARNING =
  "Firestore (12.12.0): Database 'no-such-db' not found. Please check your project configuration.";
const log = (message: string): LogParams => ({
  level: 'warn',
  message,
  args: [message],
  type: '@firebase/firestore',
});

describe('missingDatabaseIn', () => {
  it("reads the database id from Firestore's warning", () => {
    expect(missingDatabaseIn(WARNING)).toBe('no-such-db');
    expect(missingDatabaseIn("Firestore (12.12.0): Database '(default)' not found.")).toBe(
      '(default)'
    );
    expect(missingDatabaseIn('Firestore (12.12.0): Could not reach Cloud Firestore backend.')).toBe(
      null
    );
  });
});

describe('onMissingDatabase', () => {
  it('installs one warn-level log handler and calls back every listener', () => {
    const a = vi.fn();
    const b = vi.fn();
    const offA = onMissingDatabase(a);
    onMissingDatabase(b);
    expect(app.onLog).toHaveBeenCalledTimes(1);
    expect(app.onLog.mock.calls[0][1]).toEqual({ level: 'warn' });
    const handler = app.onLog.mock.calls[0][0] as (p: LogParams) => void;

    handler(log('Firestore (12.12.0): something else'));
    expect(a).not.toHaveBeenCalled();
    handler(log(WARNING));
    expect(a).toHaveBeenCalledWith('no-such-db', WARNING);
    expect(b).toHaveBeenCalledTimes(1);

    offA();
    handler(log(WARNING));
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(2);
  });
});

// What the SDK logs on each retry after RESOURCE_EXHAUSTED (LT.FIRESTORE-QUOTA.FIX-8): the
// error itself never reaches a listener or a write, since the SDK counts it as transient.
const BACKOFF =
  'Firestore (12.12.0): Using maximum backoff delay to prevent overloading the backend.';

describe('isQuotaBackoffLog', () => {
  it('knows the SDK backing off at its longest interval', () => {
    expect(isQuotaBackoffLog(BACKOFF)).toBe(true);
    expect(isQuotaBackoffLog(WARNING)).toBe(false);
    expect(isQuotaBackoffLog('Firestore (12.12.0): Could not reach Cloud Firestore backend.')).toBe(
      false
    );
  });
});

describe('onQuotaExhausted', () => {
  it('shares the one installed handler, and calls back only for the backoff line', async () => {
    // A module of its own, so this does not depend on which test installed the handler.
    vi.resetModules();
    app.onLog.mockClear();
    const fresh = await import('./firestoreLog');
    const quota = vi.fn();
    const missing = vi.fn();
    const off = fresh.onQuotaExhausted(quota);
    fresh.onMissingDatabase(missing);
    // One onLog call: every caller shares the handler.
    expect(app.onLog).toHaveBeenCalledTimes(1);
    const handler = app.onLog.mock.calls[0][0] as (p: LogParams) => void;

    handler(log(WARNING));
    expect(quota).not.toHaveBeenCalled();
    expect(missing).toHaveBeenCalledTimes(1);

    handler(log(BACKOFF));
    expect(quota).toHaveBeenCalledWith(BACKOFF);
    // The missing-database listeners do not hear it.
    expect(missing).toHaveBeenCalledTimes(1);

    off();
    handler(log(BACKOFF));
    expect(quota).toHaveBeenCalledTimes(1);
  });

  it('installs the handler when it is the first to ask', async () => {
    vi.resetModules();
    app.onLog.mockClear();
    const fresh = await import('./firestoreLog');
    const heard = vi.fn();
    fresh.onQuotaExhausted(heard);
    expect(app.onLog).toHaveBeenCalledTimes(1);
    expect(app.onLog.mock.calls[0][1]).toEqual({ level: 'warn' });
    (app.onLog.mock.calls[0][0] as (p: LogParams) => void)(log(BACKOFF));
    expect(heard).toHaveBeenCalledTimes(1);
  });
});
