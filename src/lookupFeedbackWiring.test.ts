import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// LT.PHONE.LOOKUP-FEEDBACK: a card's lookup says how it ended. App and SetCard cannot be mounted here, so the sources
// are read (as phoneServiceWiring.test.ts does).
const app = readFileSync(new URL('./App.tsx', import.meta.url), 'utf8');
const card = readFileSync(new URL('./components/SetCard.tsx', import.meta.url), 'utf8');
const service = readFileSync(new URL('../service/refresh.ts', import.meta.url), 'utf8');

describe('App hands the card the hand-off that keeps the reason', () => {
  it('uses delegateReport for the cards and keeps Update All on the outcome alone', () => {
    expect(app).toMatch(
      /const \{ desktopOnline, checkDesktop, delegate, delegateReport \} = useDesktopWorker\(/
    );
    expect(app).toMatch(
      /const cardRelay = useMemo\(\s*\(\) => \(driveBackend \? driveBackend\.delegateRefresh : delegateReport\)/
    );
    expect(app).toMatch(
      /const delegateRefresh = useMemo\(\s*\(\) => \(driveBackend \? driveBackend\.delegateRefresh : delegate\)/
    );
    expect(app).toMatch(
      /const cardDelegate = !isDemoMode && !localReader \? cardRelay : undefined;/
    );
  });

  it('gives the sets list and the Deals view the same stable prop, never an inline arrow', () => {
    expect(app).toMatch(/delegateRefresh=\{cardDelegate\}/);
    expect(app.match(/delegateRefresh=\{cardDelegate\}/g)).toHaveLength(2);
    // the batch refresh still goes through the outcome-only one
    expect(app).toMatch(/await delegateRefresh\(/);
  });
});

describe('SetCard keeps the note of each lookup until dismissed or the next one', () => {
  it('holds the note in state, clears it when a lookup starts, and draws it with a Dismiss', () => {
    expect(card).toMatch(
      /const \[lookupResult, setLookupResult\] = useState<LookupNote \| null>\(null\)/
    );
    // one clear at the start of the details lookup, one at the start of the prices lookup
    expect(card.match(/setLookupResult\(null\);/g)).toHaveLength(2);
    expect(card).toMatch(
      /<LookupNoteView\s+note=\{lookupResult\}\s+onDismiss=\{\(\) => setLookupResult\(null\)\}\s*\/>/
    );
  });

  it('notes the PC-done path and the route path of both the details and the prices lookups', () => {
    expect(card).toMatch(/lookupNote\(\{ kind: 'details', setNumber: set\.setNumber, relay \}\)/);
    expect(card).toMatch(
      /lookupNote\(\{ kind: 'details', setNumber: set\.setNumber, relay, route \}\)/
    );
    expect(card).toMatch(/lookupNote\(\{ kind: 'prices', setNumber: set\.setNumber, relay \}\)/);
    expect(card).toMatch(
      /lookupNote\(\{ kind: 'prices', setNumber: set\.setNumber, relay, route \}\)/
    );
  });

  it('says which route ran (this PC or the website) and sorts a failed answer, so no failure is silent', () => {
    expect(card).toContain("hasLocalBrowser() ? 'local-browser' : 'website'");
    expect(card).toContain('failedRoute(res.status, await serverErrorOf(res), via)');
    expect(card).toContain('failedRoute(429, null, via)');
    expect(card).toContain('route ??= failedRoute(null, null, via)');
    expect(card).toContain('detailsRoute(data, set.setNumber, via)');
    expect(card).toContain('pricesRoute(data, priceSources.length, via)');
  });

  it('accepts a bare outcome too (the Drive mailbox answers one)', () => {
    expect(card).toMatch(
      /relay = reportOfOutcome\(await delegateRefresh\('details', \[set\.id\]\)\)/
    );
    expect(card).toMatch(
      /relay = reportOfOutcome\(await delegateRefresh\('prices', \[set\.id\]\)\)/
    );
  });
});

describe('the service writes what a request found', () => {
  it("fills a tally in both steps and finishes the request with it, except for 'all'", () => {
    expect(service).toMatch(/const tallied = requestId && what !== 'all' \? tally : undefined;/);
    expect(service).toMatch(/await detailSets\(sets, signal, tallied\)/);
    expect(service).toMatch(/await priceSets\(priceable, account\.sources, signal, tallied\)/);
    expect(service).toMatch(/result && !error && !stopped \? \{ result \} : \{\}/);
  });
});
