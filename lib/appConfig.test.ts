import { describe, expect, it } from 'vitest';
import {
  DEFAULT_STORAGE,
  firebaseMissing,
  normalisePublicUrl,
  parseFirebaseConfigText,
  storageOf,
  usesFirebase,
  validateAppConfig,
} from './appConfig';

const consoleSnippet = `
// Import the functions you need from the SDKs you need
import { initializeApp } from "firebase/app";
const firebaseConfig = {
  apiKey: "AIzaSyExample-key_1",
  authDomain: "my-bricks.firebaseapp.com",
  projectId: "my-bricks",
  storageBucket: "my-bricks.firebasestorage.app",
  messagingSenderId: "1234567890",
  appId: "1:1234567890:web:abcdef",
  measurementId: "G-ABC123"
};
const app = initializeApp(firebaseConfig);
`;

describe('parseFirebaseConfigText', () => {
  it("reads the Firebase console's JavaScript snippet", () => {
    expect(parseFirebaseConfigText(consoleSnippet)).toMatchObject({
      apiKey: 'AIzaSyExample-key_1',
      authDomain: 'my-bricks.firebaseapp.com',
      projectId: 'my-bricks',
      appId: '1:1234567890:web:abcdef',
    });
  });

  it('reads JSON such as firebase-applet-config.json', () => {
    const json = JSON.stringify({
      apiKey: 'k',
      authDomain: 'a',
      projectId: 'p',
      appId: 'i',
      firestoreDatabaseId: 'named-db',
    });
    expect(parseFirebaseConfigText(json)).toEqual({
      apiKey: 'k',
      authDomain: 'a',
      projectId: 'p',
      appId: 'i',
      firestoreDatabaseId: 'named-db',
    });
  });

  it('accepts single quotes', () => {
    expect(parseFirebaseConfigText("{ projectId: 'p' }")).toEqual({ projectId: 'p' });
  });
});

describe('normalisePublicUrl', () => {
  it('drops a trailing slash', () => {
    expect(normalisePublicUrl(' https://bricks.example.com/ ')).toBe('https://bricks.example.com');
  });

  it('keeps a path, for a site under a subfolder', () => {
    expect(normalisePublicUrl('https://example.com/bricks/')).toBe('https://example.com/bricks');
  });

  it('allows plain http only for localhost', () => {
    expect(normalisePublicUrl('http://localhost:3000')).toBe('http://localhost:3000');
    expect(normalisePublicUrl('http://bricks.example.com')).toBeNull();
  });

  it('rejects things that are not addresses', () => {
    expect(normalisePublicUrl('bricks.example.com')).toBeNull();
    expect(normalisePublicUrl('javascript:alert(1)')).toBeNull();
    expect(normalisePublicUrl('https://example.com/?x=1')).toBeNull();
  });
});

describe('validateAppConfig', () => {
  const firebase = parseFirebaseConfigText(consoleSnippet);

  it('cleans a complete config and defaults the database name', () => {
    const result = validateAppConfig({
      firebase: { ...firebase, extra: 'ignored' },
      publicAppUrl: 'https://bricks.example.com/',
    });
    expect(result).toEqual({
      config: {
        firebase: {
          apiKey: 'AIzaSyExample-key_1',
          authDomain: 'my-bricks.firebaseapp.com',
          projectId: 'my-bricks',
          storageBucket: 'my-bricks.firebasestorage.app',
          messagingSenderId: '1234567890',
          appId: '1:1234567890:web:abcdef',
          firestoreDatabaseId: '(default)',
        },
        publicAppUrl: 'https://bricks.example.com',
      },
    });
  });

  it('names the missing Firebase fields', () => {
    expect(
      validateAppConfig({ firebase: { apiKey: 'k' }, publicAppUrl: 'https://x.example' })
    ).toEqual({
      error: 'The Firebase config is missing authDomain, projectId, appId.',
    });
  });

  it('requires a usable website address', () => {
    expect(validateAppConfig({ firebase, publicAppUrl: 'not a url' })).toHaveProperty('error');
    expect(validateAppConfig({ firebase })).toHaveProperty('error');
  });

  it('rejects nothing at all', () => {
    expect(validateAppConfig(null)).toHaveProperty('error');
  });
});

describe('storage', () => {
  const firebase = parseFirebaseConfigText(consoleSnippet);
  const base = { firebase, publicAppUrl: 'https://bricks.example.com' };
  const configOf = (input: unknown) => {
    const r = validateAppConfig(input);
    if (!('config' in r)) throw new Error(r.error);
    return r.config;
  };

  it('means Firebase plus a copy on this PC when a config has no choice saved', () => {
    const config = configOf(base);
    expect(config).not.toHaveProperty('storage');
    expect(storageOf(config)).toEqual({ mode: 'both', drive: false });
    expect(storageOf(null)).toEqual(DEFAULT_STORAGE);
  });

  it('gives a first run the same default as a config without a choice (the setup form shows it)', () => {
    // desktop/src/setup.ts preselects storageOf(current); with no config yet
    // that is Firebase first (desktop-kit sync plan D1-A), as for old configs.
    expect(storageOf(null)).toEqual(storageOf(configOf(base)));
    expect(storageOf(null).mode).toBe('both');
  });

  it('keeps a saved choice, with Drive off unless set', () => {
    expect(configOf({ ...base, storage: { mode: 'local', drive: true } }).storage).toEqual({
      mode: 'local',
      drive: true,
    });
    expect(configOf({ ...base, storage: { mode: 'both' } }).storage).toEqual({
      mode: 'both',
      drive: false,
    });
  });

  it('needs no Firebase project or website on this PC only, and keeps a complete project', () => {
    const local = configOf({ storage: { mode: 'local', drive: false } });
    expect(local).toEqual({
      firebase: null,
      publicAppUrl: null,
      storage: { mode: 'local', drive: false },
    });
    expect(usesFirebase(local)).toBe(false);
    expect(firebaseMissing(local)).toBe(false);

    // Kept for switching back, but not used.
    const kept = configOf({ ...base, storage: { mode: 'local', drive: false } });
    expect(kept.firebase?.projectId).toBe('my-bricks');
    expect(usesFirebase(kept)).toBe(false);
    // An incomplete one is dropped rather than refused: it is not needed here.
    expect(
      configOf({ firebase: { apiKey: 'k' }, storage: { mode: 'local', drive: false } }).firebase
    ).toBeNull();
    // A website address that is given must still be a real one.
    expect(
      validateAppConfig({ publicAppUrl: 'nope', storage: { mode: 'local', drive: false } })
    ).toHaveProperty('error');
  });

  it("runs 'both' without a project on this PC, with the warning", () => {
    const missing = configOf({ storage: { mode: 'both', drive: false } });
    expect(missing.firebase).toBeNull();
    expect(usesFirebase(missing)).toBe(false);
    expect(firebaseMissing(missing)).toBe(true);
    expect(usesFirebase(configOf(base))).toBe(true);
    // A file from before the choice existed always had a project.
    expect(validateAppConfig({ publicAppUrl: 'https://x.example' })).toHaveProperty('error');
  });

  it('refuses an unknown mode or a non-boolean Drive setting', () => {
    expect(validateAppConfig({ ...base, storage: { mode: 'cloud' } })).toHaveProperty('error');
    expect(validateAppConfig({ ...base, storage: { mode: 'both', drive: 'yes' } })).toHaveProperty(
      'error'
    );
  });
});
