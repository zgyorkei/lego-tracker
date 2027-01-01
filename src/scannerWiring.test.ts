import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// LT.SCANNER.MAKE (the user: "it should only be available in the pwa of lego tracker, as a new menu in the bottom bar
// called Scanner"). App cannot be mounted here, so the source is read (as phoneServiceWiring.test.ts does).
const app = readFileSync(new URL('./App.tsx', import.meta.url), 'utf8');
const screen = readFileSync(new URL('./components/ScannerScreen.tsx', import.meta.url), 'utf8');
const parity = readFileSync(
  new URL('../docs/parity/LT.SCANNER-parity.md', import.meta.url),
  'utf8'
);

describe('the Scanner is a phone view only (LT.SCANNER.MAKE)', () => {
  it('shows /scanner only on a phone or a tablet, by the device', () => {
    expect(app).toMatch(/const \[routeView, setView\] = useViewRoute\(\);/);
    expect(app).toMatch(/const view = shownView\(routeView, onPhone\);/);
    expect(app).toMatch(/const onPhone = useMemo\(\(\) => onPhoneDevice\(\), \[\]\)/);
    expect(app).not.toMatch(/scanner[^\n]*(innerWidth|matchMedia)/i);
  });

  it('gives the bottom bar its Scanner cell only on a phone, and the PC toolbar none', () => {
    expect(app).toMatch(
      /scanner=\{\s*onPhone\s+\?\s*\{ active: showScanner, onPress: showScanner \? closeScanner : openScanner \}\s*:\s*undefined\s*\}/
    );
    // the toolbar switch (the PC layout) is never given a scanner
    expect(app).toMatch(/<StatusFilterSwitch filter=\{filter\} onChange=\{setFilter\} \/>/);
    // the header (PC and phone) has no Scanner button
    expect(app.match(/openScanner/g)).toHaveLength(2);
  });

  it('loads the Scanner lazily and reads the account table only for a signed-in Firestore account', () => {
    expect(app).toMatch(
      /const ScannerScreen = lazy\(\(\) => import\('\.\/components\/ScannerScreen'\)\);/
    );
    expect(app).toMatch(/remoteUid=\{isDemoMode \? null : \(firebaseUser\?\.uid \?\? null\)\}/);
    expect(app).toMatch(/deviceKey=\{isDemoMode \? 'demo' : \(uid \?\? 'signed-out'\)\}/);
    expect(screen).toMatch(/useScannerTable\(remoteUid, deviceKey\)/);
  });

  it("is written down as PWA-only by the user's choice, so no parity item is raised", () => {
    expect(parity).toMatch(/PWA-only/);
    expect(parity).toMatch(/no parity item/i);
  });
});
