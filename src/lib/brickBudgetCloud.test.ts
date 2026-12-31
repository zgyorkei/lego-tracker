import { describe, expect, it, vi } from 'vitest';

// Nothing here may start Firebase or reach BrickBudget's project: the modules are stand-ins.
const fb = vi.hoisted(() => ({
  initializeApp: vi.fn(),
  signOut: vi.fn(),
  onSnapshot: vi.fn(),
}));
vi.mock('firebase/app', () => ({ initializeApp: fb.initializeApp }));
vi.mock('firebase/auth', () => ({
  GoogleAuthProvider: class {},
  getAuth: vi.fn(),
  onAuthStateChanged: vi.fn(),
  signInWithPopup: vi.fn(),
  signOut: fb.signOut,
}));
vi.mock('firebase/firestore', () => ({
  collection: vi.fn(),
  doc: vi.fn(),
  initializeFirestore: vi.fn(),
  memoryLocalCache: vi.fn(),
  onSnapshot: fb.onSnapshot,
}));

import {
  BRICKBUDGET_CLOUD,
  cloudFailureText,
  connectErrorText,
  disconnectBrickBudget,
  issuesPart,
  readCloudConfig,
} from './brickBudgetCloud';

const web = {
  apiKey: 'public-web-key',
  authDomain: 'budget.firebaseapp.com',
  projectId: 'budget',
  appId: '1:2:web:3',
};

describe("BrickBudget's Firebase web config", () => {
  it('reads the JSON setting, with the default database when none is named', () => {
    expect(readCloudConfig(JSON.stringify(web))).toEqual({
      ...web,
      firestoreDatabaseId: '(default)',
    });
    expect(
      readCloudConfig(
        JSON.stringify({
          ...web,
          firestoreDatabaseId: 'budget-db',
          messagingSenderId: '42',
          storageBucket: ' budget.appspot.com ',
          extra: 'ignored',
        })
      )
    ).toEqual({
      ...web,
      firestoreDatabaseId: 'budget-db',
      messagingSenderId: '42',
      storageBucket: 'budget.appspot.com',
    });
  });

  it('is null when the setting is missing, not JSON or not whole', () => {
    expect(readCloudConfig(undefined)).toBeNull();
    expect(readCloudConfig('  ')).toBeNull();
    expect(readCloudConfig('{not json')).toBeNull();
    expect(readCloudConfig('[1]')).toBeNull();
    expect(readCloudConfig(JSON.stringify({ ...web, appId: '' }))).toBeNull();
    expect(readCloudConfig(JSON.stringify({ ...web, projectId: 7 }))).toBeNull();
    expect(readCloudConfig(JSON.stringify({ ...web, firestoreDatabaseId: '../other' }))).toBeNull();
  });

  // A local .env with the setting makes this build one with it.
  it.skipIf(!!import.meta.env.VITE_BRICKBUDGET_FIREBASE_CONFIG)(
    'is off in a build without it, and then nothing starts',
    async () => {
      expect(BRICKBUDGET_CLOUD).toBeNull();
      await disconnectBrickBudget();
      expect(fb.initializeApp).not.toHaveBeenCalled();
      expect(fb.signOut).not.toHaveBeenCalled();
    }
  );
});

// LT.PHONE.MAGAZINES-EMPTY: an empty answer from the browser's own cache is not "no magazines".
describe("what a magazines snapshot tells the view (a phone's synced copy)", () => {
  const doc = (id: string) => ({
    id,
    data: () => ({ id, title: `LEGO Batman ${id}`, series: 'LEGO Batman' }),
  });
  const snap = (ids: string[], fromCache: boolean) => ({
    docs: ids.map(doc),
    metadata: { fromCache },
  });

  it('reports an empty answer from the cache as a failed read, with no issues', () => {
    const part = issuesPart(snap([], true));
    expect(part.issues).toBeUndefined();
    expect(part.error).toMatch(/Could not reach BrickBudget/);
  });

  it("reports an empty answer from the server as 'no magazines', and clears an earlier failure", () => {
    expect(issuesPart(snap([], false))).toEqual({ issues: [], error: null });
  });

  it('reports documents as issues whether the server or the cache gave them', () => {
    for (const fromCache of [false, true]) {
      const part = issuesPart(snap(['6112'], fromCache));
      expect(part.issues?.map((i) => i.id)).toEqual(['6112']);
      expect(part.error).toBeNull();
    }
  });

  it('words a refused listener apart from any other failure', () => {
    expect(cloudFailureText({ code: 'permission-denied' })).toBe(
      "This account cannot read BrickBudget's magazines."
    );
    expect(cloudFailureText({ code: 'unavailable' })).toBe(
      "Could not read BrickBudget's magazines."
    );
    expect(cloudFailureText(null)).toBe("Could not read BrickBudget's magazines.");
  });
});

describe('a failed connect', () => {
  it('says nothing when the user closed the popup', () => {
    expect(connectErrorText({ code: 'auth/popup-closed-by-user' })).toBeNull();
    expect(connectErrorText({ code: 'auth/cancelled-popup-request' })).toBeNull();
  });

  it("says why in the user's words", () => {
    expect(connectErrorText({ code: 'auth/popup-blocked' })).toMatch(/blocked the sign-in window/);
    expect(connectErrorText({ code: 'auth/unauthorized-domain' })).toMatch(
      /does not allow sign-in from this address/
    );
    expect(connectErrorText({ code: 'auth/network-request-failed' })).toMatch(/No connection/);
    expect(connectErrorText({ code: 'auth/internal-error' })).toBe(
      'Could not connect BrickBudget (auth/internal-error).'
    );
    expect(connectErrorText(new Error('x'))).toBe('Could not connect BrickBudget.');
    expect(connectErrorText(null)).toBe('Could not connect BrickBudget.');
  });
});
