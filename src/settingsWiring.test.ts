import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// LT.PHONE.SETTINGS.MAKE: App cannot be mounted here, so its source is read (as dealsWiring.test.ts does) to hold the
// wiring of the Settings view, the gear, the phone's bottom bar and the addresses.
const app = readFileSync(new URL('./App.tsx', import.meta.url), 'utf8');
const main = readFileSync(new URL('./main.tsx', import.meta.url), 'utf8');
const hook = readFileSync(new URL('./hooks/useViewRoute.ts', import.meta.url), 'utf8');

describe('the header', () => {
  it('has a gear that opens and closes Settings, with the word from 640 px up', () => {
    expect(app).toMatch(/onClick=\{showSettings \? closeSettings : openSettings\}/);
    expect(app).toMatch(/aria-label="Settings"\s+aria-pressed=\{showSettings\}/);
    expect(app).toContain(
      '<SettingsIcon size={14} /> <span className="hidden sm:inline">Settings</span>'
    );
  });

  it('no longer holds the currency select, the data select, Sources or Sign out', () => {
    expect(app).not.toContain('id="display-currency"');
    expect(app).not.toContain('id="data-source"');
    expect(app).not.toContain('aria-label="Price sources"');
    expect(app).not.toContain('aria-label="Sign out"');
    expect(app).not.toContain('aria-label="Exit Demo"');
    expect(app).not.toContain('WebStorageDialog');
    expect(app).not.toContain('showPriceSourcesSetting');
  });

  it("hides Magazines on the phone, where it is the bottom bar's fourth cell", () => {
    expect(app).toMatch(/aria-label="Magazines"[\s\S]*?max-md:hidden/);
    expect(app).toMatch(
      /magazines=\{\{\s*active: showMagazines,\s*onPress: showMagazines \? closeMagazines : openMagazines,?\s*\}\}/
    );
  });

  it('has no round Looks button any more: the Looks are in Settings', () => {
    expect(app).not.toContain('Palette');
    expect(app).not.toContain('showThemeSelector');
    expect(app).toMatch(/looks=\{LOOKS\}\s+look=\{currentTheme\}\s+onLook=\{setCurrentTheme\}/);
  });
});

describe('the Settings view in App', () => {
  it('is a view like Magazines and Deals, on the one deal percentage and the one price sources hook', () => {
    expect(app).toContain('<SettingsView');
    expect(app).toMatch(/dealThreshold=\{dealThreshold\}\s+onDealThreshold=\{setDealThreshold\}/);
    expect(app).toMatch(/savePriceSources=\{savePriceSources\}/);
    expect(app.match(/useDealThreshold\(/g)).toHaveLength(1);
    expect(app.match(/usePriceSources\(/g)).toHaveLength(1);
  });

  it('keeps the data choice and the display currency stored the way they were', () => {
    expect(app).toMatch(/writeSourcePreference\(next\)/);
    expect(app).toContain("writeStored('legoDisplayCurrency', currency)");
  });

  it('says a refused deal percentage in Settings and the Deals view, and as a toast elsewhere', () => {
    expect(app).toMatch(/dealThresholdError && !showDeals && !showSettings/);
  });

  it('keeps the phone bar in every view, lit only in the sets, and clears the foot of the page', () => {
    expect(app).not.toMatch(/\{!showMagazines && \(\s*<StatusFilterBottomBar/);
    expect(app).toMatch(
      /<main className="[^"]*max-md:pb-\[calc\(6rem\+env\(safe-area-inset-bottom\)\)\]"/
    );
  });

  it("opens from the tray's Settings... even before sign-in, and stays after it", () => {
    expect(app).toMatch(
      /if \(action\?\.settings\) \{\s+quickAction\.current = null;\s+setView\('settings'\);/
    );
  });
});

describe('the addresses', () => {
  it('keeps the view in App as state read from the address and written to it', () => {
    // LT.SCANNER.MAKE: the address's view goes through shownView, which shows the sets for /scanner off a phone.
    expect(app).toContain('const [routeView, setView] = useViewRoute();');
    expect(app).toContain('const view = shownView(routeView, onPhone);');
    expect(hook).toContain("window.addEventListener('popstate'");
    expect(hook).toContain('window.history.pushState(');
    expect(hook).not.toMatch(/setInterval|setTimeout/);
  });

  it('is still hand-rolled routing: main.tsx has no router library, and /registry stays its own page', () => {
    expect(main).toContain('registryMatch');
    expect(main).not.toMatch(/react-router/);
  });
});
