import { describe, expect, it } from 'vitest';
import {
  CLOUD_SETTING,
  emptyMagazinesNote,
  pickMagazineSource,
  type CloudState,
  type SourceFacts,
} from './magazineSource';

// LT.PHONE.MAGAZINES-EMPTY: where the list comes from and what the empty view says, by reason.

const facts = (extra: Partial<SourceFacts> = {}): SourceFacts => ({
  demo: false,
  hasCatalog: false,
  asked: true,
  useCloud: true,
  cloudState: 'connected',
  hasCloudIssues: false,
  cloudFailed: false,
  ...extra,
});

describe('pickMagazineSource', () => {
  it("is Demo Mode's own list, then this PC's service when it answered", () => {
    expect(pickMagazineSource(facts({ demo: true, hasCatalog: true }))).toBe('demo');
    expect(pickMagazineSource(facts({ hasCatalog: true, asked: true, useCloud: false }))).toBe(
      'service'
    );
  });

  it('is still checking until the service has been asked once', () => {
    expect(pickMagazineSource(facts({ asked: false }))).toBe('checking');
  });

  it('is none when the build has no BrickBudget connection to read (the phone of the deployed site)', () => {
    expect(pickMagazineSource(facts({ useCloud: false, cloudState: 'off' }))).toBe('none');
  });

  it('follows the synced copy: checking while looked up, none when nobody is connected', () => {
    expect(pickMagazineSource(facts({ cloudState: 'checking' }))).toBe('checking');
    expect(pickMagazineSource(facts({ cloudState: 'signed-out' }))).toBe('none');
    expect(pickMagazineSource(facts({ cloudState: 'connecting' }))).toBe('none');
  });

  it('is the synced copy once its issues arrive, even an empty list', () => {
    expect(pickMagazineSource(facts({ hasCloudIssues: true }))).toBe('cloud');
    expect(pickMagazineSource(facts({ hasCloudIssues: true, cloudFailed: true }))).toBe('cloud');
  });

  it('waits for a connected copy that has not answered, and ends the wait when its read failed', () => {
    expect(pickMagazineSource(facts())).toBe('checking');
    expect(pickMagazineSource(facts({ cloudFailed: true }))).toBe('none');
  });
});

describe('emptyMagazinesNote', () => {
  const note = (
    source: Parameters<typeof emptyMagazinesNote>[0]['source'],
    cloudState: CloudState,
    phone: boolean
  ) => emptyMagazinesNote({ source, cloudState, phone });

  it("keeps the PC's words exactly (the Chrome app acts like the desktop app)", () => {
    expect(note('none', 'off', false)).toEqual({
      text: 'The magazines are read on your PC, and this device has no copy of them.',
      setting: null,
    });
    expect(note('none', 'signed-out', false).text).toBe(
      'The magazines are read on your PC. Connect BrickBudget to see its synced copy here, read-only.'
    );
    expect(note('none', 'connecting', false).text).toBe(
      'The magazines are read on your PC. Connect BrickBudget to see its synced copy here, read-only.'
    );
    expect(note('service', 'off', false).text).toBe(
      'BrickBudget on this PC has not read the magazines yet. Its first read lists them here.'
    );
  });

  it('tells a phone to connect BrickBudget when nobody is connected', () => {
    for (const state of ['signed-out', 'connecting'] as const) {
      const n = note('none', state, true);
      expect(n.text).toBe(
        'The magazines are kept in BrickBudget. Connect BrickBudget to see its synced copy here, read-only.'
      );
      expect(n.setting).toBeNull();
      // Never the PC's wording on a phone: it has no PC to read them on.
      expect(n.text).not.toContain('your PC');
    }
  });

  it("tells a phone the build lacks BrickBudget's connection details, and names the setting to add", () => {
    const n = note('none', 'off', true);
    expect(n.setting).toBe(CLOUD_SETTING);
    expect(CLOUD_SETTING).toBe('VITE_BRICKBUDGET_FIREBASE_CONFIG');
    expect(n.text).toContain('built without BrickBudget');
    expect(n.text).toContain('deploy again');
    expect(n.text).not.toContain('this device has no copy of them');
  });

  it('says a connected copy could not be read, on a phone and on a PC alike', () => {
    for (const phone of [true, false]) {
      const n = note('none', 'connected', phone);
      expect(n.text).toContain('connected, but its magazines could not be read');
      expect(n.setting).toBeNull();
    }
  });

  it('asks for the right Google account when the synced copy is empty', () => {
    const n = note('cloud', 'connected', true);
    expect(n.text).toContain("BrickBudget's synced copy has no magazines yet.");
    expect(n.text).toContain('Google account BrickBudget uses');
    expect(note('cloud', 'connected', false).text).toBe(n.text);
  });
});
