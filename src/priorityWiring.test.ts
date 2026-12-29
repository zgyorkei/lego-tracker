import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// LT.PRIORITY-EDIT: a set's priority can be changed after it was added. App and SetCard
// cannot be mounted here, so their sources are read (as stripWiring.test.ts does).
const app = readFileSync(new URL('./App.tsx', import.meta.url), 'utf8');
const card = readFileSync(new URL('./components/SetCard.tsx', import.meta.url), 'utf8');

describe('the add form and the card share one low / medium / high control', () => {
  it('the add form uses PriorityPicker for the new set', () => {
    expect(app).toMatch(/<PriorityPicker\s+value=\{newPriority\}\s+onChange=\{setNewPriority\}/);
    expect(app).toMatch(/priority:\s*newPriority/);
  });

  it("the card's priority dialog uses it for the set's own priority", () => {
    expect(card).toMatch(/<PriorityPicker\s+value=\{set\.priority\}\s+onChange=\{choosePriority\}/);
  });
});

describe("the card's priority badge", () => {
  it('opens the dialog when the card is editable', () => {
    expect(card).toMatch(
      /onClick=\{\(\) => setShowPriorityPicker\(true\)\}[\s\S]{0,400}title="Change priority"/
    );
  });

  it("stays a plain label in Demo Mode (readOnly), like the card's other edits", () => {
    expect(card).toMatch(/\{readOnly \? \(\s*<span[\s\S]{0,200}priorityClass\(set\.priority\)/);
    expect(card).toMatch(/\{showPriorityPicker && !readOnly && \(/);
  });

  it("saves through onUpdate, the card's one path for the set's other editable fields", () => {
    expect(card).toMatch(
      /const choosePriority = \(next: Priority\) => \{[\s\S]*?priorityUpdate\(set, next\)[\s\S]*?onUpdate\(set\.id, updates\)/
    );
    // and the App hands every card the same updateSet its other edits use (through updateCardSet,
    // which only swaps in the demo copy in Demo Mode, LT.SET-EDIT)
    expect(app).toMatch(/onUpdate=\{updateCardSet\}/);
    expect(app).toMatch(/await updateSet\(id, updates\)/);
  });

  it('keeps the sort menus priority orders', () => {
    expect(app).toContain('<option value="priority-desc">Priority (High to Low)</option>');
    expect(app).toContain('<option value="priority-asc">Priority (Low to High)</option>');
  });
});
