import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// LT.SET-EDIT: every added set can be edited, on the phone and on the PC. App, SetCard and the
// dialog cannot be mounted here (no jsdom in the repo), so their sources are read, as
// priorityWiring.test.ts and dealSaveWiring.test.ts do.
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const app = read('./App.tsx');
const card = read('./components/SetCard.tsx');
const dialog = read('./components/SetEditDialog.tsx');
const view = read('./components/DealsView.tsx');

describe("the card's Edit entry", () => {
  it('is one pencil button on every card, labelled for a screen reader', () => {
    expect(card).toMatch(
      /onClick=\{\(\) => setShowEditDialog\(true\)\}[\s\S]{0,400}aria-label="Edit set"/
    );
    expect(card).toContain('title="Edit set"');
  });

  it('has no readOnly gate, so Demo Mode can edit too (in memory)', () => {
    const button = card.match(/<button[^>]*?\n[^<]*?setShowEditDialog\(true\)[\s\S]*?<\/button>/);
    expect(button).not.toBeNull();
    expect(button?.[0]).not.toMatch(/readOnly/);
    expect(card).toMatch(/\{showEditDialog && \(\s*<SetEditDialog/);
    expect(card).not.toMatch(/\{showEditDialog && !readOnly/);
  });

  it('sits in the header button row that the phone and the PC layout share, not in a layout branch', () => {
    const edit = card.indexOf('setShowEditDialog(true)');
    const refresh = card.indexOf('title="Refresh Name/Image"');
    expect(edit).toBeGreaterThan(0);
    expect(refresh).toBeGreaterThan(edit);
    // no sm:/md:/hidden class on the button itself
    const open = card.lastIndexOf('<button', edit);
    expect(card.slice(open, edit)).not.toMatch(/\bhidden\b|max-md:|md:hidden|sm:hidden/);
  });

  it("hands the dialog the set, the account's percentage, the known themes and the one save path", () => {
    expect(card).toMatch(
      /<SetEditDialog[\s\S]*?set=\{set\}[\s\S]*?global=\{dealThreshold\}[\s\S]*?themes=\{themes\}[\s\S]*?priceSources=\{priceSources\}[\s\S]*?onUpdate=\{onUpdate\}/
    );
  });

  it('says a refused save on the card, where the deal percentage dialog says its own', () => {
    expect(card).toMatch(/<SetEditDialog[\s\S]*?onError=\{setDealSaveMessage\}/);
    expect(card).toMatch(/\{dealSaveMessage && \(\s*<p role="alert"/);
  });

  it('is not the only way in: the deal chip dialog and the priority badge still work', () => {
    expect(card).toContain('<DealThresholdDialog');
    expect(card).toMatch(/setShowPriorityPicker\(true\)/);
  });
});

describe('the dialog', () => {
  it('writes through planSetEdit, one update of the changed fields, and nothing when none changed', () => {
    expect(dialog).toMatch(/planSetEdit\(set, draft, themes\)/);
    expect(dialog).toMatch(/if \(!updates\) return;/);
    const calls = dialog.match(/onUpdate\(set\.id,/g) ?? [];
    expect(calls).toHaveLength(1);
  });

  it('checks the form before it closes, and closes before it writes (Cancel never writes)', () => {
    expect(dialog).toMatch(
      /setEditErrors\(draft, set\);[\s\S]*?if \(Object\.keys\(found\)\.length > 0\) return;[\s\S]*?onClose\(\);/
    );
    // the cancel button and the modal's own close both go to onClose, never to a save
    expect(dialog).toMatch(/onCancel=\{onClose\}/);
    expect(dialog).toMatch(/<Modal onClose=\{onClose\}/);
  });

  it('tells a refused save with the fields the rules must allow, never swallows it', () => {
    expect(dialog).toMatch(
      /dealSaveError\(err, 'the changes to this set', false, 'setNumber and dealThreshold'\)/
    );
    expect(dialog).not.toMatch(/\.catch\(\(\) => \{\}\)/);
  });

  it('reads nothing: no fetch, no backend of its own (the card re-reads a changed number itself)', () => {
    expect(dialog).not.toMatch(/\bfetch\(|lookupFetch|getDocs?\(|onSnapshot|getDb\(/);
  });

  it('reuses the add form and the deal dialog controls instead of a copy', () => {
    expect(dialog).toContain("from './PriorityPicker'");
    expect(dialog).toContain("from './DealThreshold'");
    expect(dialog).toMatch(/<PriorityPicker/);
    expect(dialog).toMatch(/<DealStepper/);
  });
});

describe('the one save path of the cards', () => {
  it('is updateCardSet, in the sets list and in the Deals view cards', () => {
    expect(app).toMatch(/const updateCardSet = useCallback\(/);
    const uses = app.match(/onUpdate=\{updateCardSet\}/g) ?? [];
    expect(uses).toHaveLength(2);
    // no card is still handed the bare updateSet
    expect(app).not.toMatch(/<SetCard[\s\S]{0,200}onUpdate=\{updateSet\}/);
  });

  it('edits the demo copy in memory in Demo Mode, and never reaches the backend there', () => {
    expect(app).toMatch(
      /const updateCardSet = useCallback\(\s*async \(id: string, updates: Partial<LegoSet>\): Promise<void> => \{\s*if \(isDemoMode\) \{\s*setMockSets\(\(prev\) => prev\.map\(\(s\) => \(s\.id === id \? \{ \.\.\.s, \.\.\.updates \} : s\)\)\);\s*return;\s*\}\s*await updateSet\(id, updates\);/
    );
  });

  it('is a stable callback, so the memoised cards hold (deps are the demo flag and updateSet)', () => {
    expect(app).toMatch(/\[isDemoMode, updateSet\]\s*\);/);
  });

  it('reaches the Deals view through its card renderer, which lists it as a dependency', () => {
    expect(app).toMatch(
      /const renderDealSet = useCallback\([\s\S]*?onUpdate=\{updateCardSet\}[\s\S]*?\[\s*updateCardSet,/
    );
    // the view only renders what it is handed: it has no save path of its own for a set's fields
    expect(view).not.toMatch(/updateSet|onUpdate\(/);
  });
});
