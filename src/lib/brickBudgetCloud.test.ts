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
  connectErrorText,
  disconnectBrickBudget,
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
