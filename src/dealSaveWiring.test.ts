import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// LT.DEAL-SAVE-PHONE: a deal percentage set on the phone did not save and fell back to the
// default without a word. The hook, the dialog and the views cannot be mounted here (no jsdom in
// the repo), so the sources are read, as dealsWiring.test.ts does.
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const app = read('./App.tsx');
const card = read('./components/SetCard.tsx');
const view = read('./components/DealsView.tsx');
const dialog = read('./components/DealThreshold.tsx');
const hook = read('./hooks/useDealThreshold.ts');
const sets = read('./hooks/useSets.ts');

describe('the account-wide percentage', () => {
  it('is saved through the saver, which flushes on hide and on unmount', () => {
    expect(hook).toContain('createThresholdSaver');
    expect(hook).toMatch(/page: page \?\? browserPage\(\)/);
    expect(hook).toMatch(/return \(\) => \{\s*saver\.dispose\(\);/);
    expect(hook).toContain('saver.resume()');
  });

  it('has no bare timer of its own any more', () => {
    expect(hook).not.toMatch(/setTimeout/);
  });

  it('keeps an older stored value from replacing a change the account has not confirmed', () => {
    expect(hook).toMatch(/saverRef\.current\?\.dirty\(\)/);
  });

  it('is told the account, so the unconfirmed value is kept per account', () => {
    expect(app).toMatch(/useDealThreshold\(backend, isDemoMode, uid\)/);
    expect(hook).toContain('DEAL_THRESHOLD_UNSAVED_KEY');
  });

  it('tells a refused save in the Deals view and Settings and, outside them, in the page toast', () => {
    expect(hook).toContain('setError(dealSaveError(err,');
    expect(view).toMatch(/\{thresholdError && \(\s*<p role="alert"/);
    // Settings (LT.PHONE.SETTINGS.MAKE) edits the same value and shows the message itself.
    expect(app).toMatch(
      /if \(dealThresholdError && !showDeals && !showSettings\) setActionError\(dealThresholdError\)/
    );
    expect(app).toMatch(/dealThresholdError=\{dealThresholdError\}/);
  });
});

describe("a set's own percentage", () => {
  it('no longer swallows a failed save: the dialog hands the message on', () => {
    expect(dialog).not.toMatch(/\.catch\(\(\) => \{\}\)/);
    expect(dialog).toMatch(/onError\?\.\(dealSaveError\(err, "this set's deal percentage"\)\)/);
  });

  it('is shown on the card and in the Deals view', () => {
    expect(card).toMatch(/onError=\{setDealSaveMessage\}/);
    expect(card).toMatch(/\{dealSaveMessage && \(\s*<p role="alert"/);
    expect(view).toMatch(/onError=\{setSetSaveError\}/);
    expect(view).toMatch(/\{setSaveError && \(\s*<p role="alert"/);
  });

  it("keeps the backend's own error, so a refusal by the rules can be told from a lost connection", () => {
    expect(sets).toMatch(/throw err instanceof Error \? err : new Error\(message\)/);
  });
});

describe('the percentage field', () => {
  it('is text with a numeric keypad, not a number field a phone keyboard empties', () => {
    expect(dialog).not.toMatch(/<input\s+type="number"/);
    expect(dialog).toMatch(/type="text"\s+inputMode="numeric"/);
    expect(dialog).toContain('parseTypedThreshold(text)');
    expect(dialog).toContain('typedNumber(draft)');
  });
});
