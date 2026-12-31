// LT.PHONE.MAGAZINES-EMPTY: where the Magazines view's list comes from, and what it says when there is none.
//
// The phone never has BrickBudget's local service, so its list is BrickBudget's synced copy, which this build can read
// only when VITE_BRICKBUDGET_FIREBASE_CONFIG was set when it was built. The phone showed "this device has no copy of
// them" for every reason alike (the setting missing from the build, nobody connected, a refused or failed read), which
// told the user nothing to do. Pure, so each reason's words are tested (magazineSource.test.ts).

/**
 * Where the list comes from: this PC's bt-magazines (`service`), BrickBudget's synced copy (`cloud`, the phone),
 * Demo Mode's made-up issues (`demo`), nowhere on this device (`none`), or still asking.
 */
export type MagazineSource = 'checking' | 'service' | 'cloud' | 'demo' | 'none';

/**
 * The synced copy's connection: not set up in this build (`off`), being looked up, nobody connected, the sign-in
 * popup open, or connected.
 */
export type CloudState = 'off' | 'checking' | 'signed-out' | 'connecting' | 'connected';

/** The build setting that holds BrickBudget's Firebase web config (not a secret). */
export const CLOUD_SETTING = 'VITE_BRICKBUDGET_FIREBASE_CONFIG';

export interface SourceFacts {
  demo: boolean;
  /** This PC's service answered with its catalog. */
  hasCatalog: boolean;
  /** The service has been asked once (on a phone: skipped, so at once). */
  asked: boolean;
  /** The synced copy is the one to read (no service, the build knows BrickBudget's project). */
  useCloud: boolean;
  cloudState: CloudState;
  /** The synced copy's issues have arrived. */
  hasCloudIssues: boolean;
  /** The synced copy's listener reported a failure (refused, offline, or could not start) and no issues came. */
  cloudFailed: boolean;
}

/**
 * The list's source. A connected copy whose read failed is `none`, not `checking`: it used to wait for ever on "Looking
 * for the magazines..." because the issues never came, and the failure's own words were never shown.
 */
export function pickMagazineSource(f: SourceFacts): MagazineSource {
  if (f.demo) return 'demo';
  if (f.hasCatalog) return 'service';
  if (!f.asked) return 'checking';
  if (!f.useCloud) return 'none';
  if (f.cloudState === 'connected') {
    if (f.hasCloudIssues) return 'cloud';
    return f.cloudFailed ? 'none' : 'checking';
  }
  return f.cloudState === 'checking' ? 'checking' : 'none';
}

export interface EmptyNote {
  text: string;
  /** The build setting to add, when that is what is missing (shown as code under the text). */
  setting: string | null;
}

/**
 * What the empty Magazines view says, by why it is empty. A PC (the Chrome app acts like the desktop app) keeps its own
 * words; a phone or a tablet, which can never have the service, is told the real reason and what to do.
 */
export function emptyMagazinesNote(f: {
  source: MagazineSource;
  cloudState: CloudState;
  phone: boolean;
}): EmptyNote {
  if (f.source === 'service')
    return {
      text: 'BrickBudget on this PC has not read the magazines yet. Its first read lists them here.',
      setting: null,
    };
  if (f.source === 'cloud')
    return {
      text: "BrickBudget's synced copy has no magazines yet. Open BrickBudget on your PC once so it syncs them, and check that this is the Google account BrickBudget uses.",
      setting: null,
    };
  if (f.cloudState === 'connected')
    return {
      text: "BrickBudget is connected, but its magazines could not be read just now. Disconnect and connect again, or try later.",
      setting: null,
    };
  const canConnect = f.cloudState === 'signed-out' || f.cloudState === 'connecting';
  if (!f.phone)
    return {
      text: canConnect
        ? 'The magazines are read on your PC. Connect BrickBudget to see its synced copy here, read-only.'
        : 'The magazines are read on your PC, and this device has no copy of them.',
      setting: null,
    };
  if (canConnect)
    return {
      text: 'The magazines are kept in BrickBudget. Connect BrickBudget to see its synced copy here, read-only.',
      setting: null,
    };
  return {
    text: "This phone cannot show the magazines yet: this copy of LEGO Tracker was built without BrickBudget's connection details, so there is no synced copy for it to read. Add the setting below to the website's hosting and deploy again.",
    setting: CLOUD_SETTING,
  };
}
