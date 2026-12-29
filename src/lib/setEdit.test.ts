import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkOp } from '../../lib/data/ops';
import { SET_UPDATABLE_FIELDS } from '../../lib/data/setFields';
import type { LegoSet } from '../types';
import {
  editDraftOf,
  numberChangeNote,
  parseQuantity,
  planSetEdit,
  setEditErrors,
  type SetEditDraft,
} from './setEdit';

const planned: LegoSet = {
  id: 'A'.repeat(20),
  userId: 'u1',
  setNumber: '75192',
  name: 'Millennium Falcon',
  status: 'planned',
  priority: 'medium',
  legoPriceHuf: 249990,
  productImage: 'https://img/falcon.png',
  legoUrl: 'https://lego.example/75192',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  theme: 'Star Wars',
  hasFetchedLegoInfo: true,
  isTemporary: true,
  releaseDate: '2017-10-01',
  marketPrices: { exchangeRate: 400 },
  minifigures: [{ id: 'f1', name: 'Han', image: null }],
  minifiguresStatus: { f1: 'got' },
};

const ordered: LegoSet = {
  ...planned,
  status: 'ordered',
  orderedPriceHuf: 200000,
  orderedDate: '2026-02-02T00:00:00.000Z',
  quantity: 2,
};

const GLOBAL = 20;
const draft = (set: LegoSet, over: Partial<SetEditDraft> = {}): SetEditDraft => ({
  ...editDraftOf(set, GLOBAL),
  ...over,
});
const plan = (set: LegoSet, over: Partial<SetEditDraft> = {}, known: string[] = []) =>
  planSetEdit(set, draft(set, over), known);

describe('editDraftOf', () => {
  it("starts from the set's current values", () => {
    expect(editDraftOf(planned, GLOBAL)).toEqual({
      setNumber: '75192',
      name: 'Millennium Falcon',
      theme: 'Star Wars',
      priority: 'medium',
      dealOwn: false,
      dealValue: GLOBAL,
      quantity: '1',
    });
  });

  it("shows the set's own deal percentage when it has one, the global one otherwise", () => {
    const own = editDraftOf({ ...planned, dealThreshold: 35 }, GLOBAL);
    expect(own).toMatchObject({ dealOwn: true, dealValue: 35 });
    expect(editDraftOf({ ...planned, dealThreshold: null }, 25)).toMatchObject({
      dealOwn: false,
      dealValue: 25,
    });
  });

  it('shows the purchased quantity', () => {
    expect(editDraftOf(ordered, GLOBAL).quantity).toBe('2');
  });

  it('copes with an old document that lacks a theme or a priority', () => {
    const old = { ...planned, theme: undefined, priority: undefined } as unknown as LegoSet;
    expect(editDraftOf(old, GLOBAL)).toMatchObject({ theme: '', priority: 'medium' });
  });
});

describe('what the form refuses', () => {
  it('needs a set number of letters, digits and hyphens, at most 20', () => {
    const bad = (setNumber: string) => setEditErrors(draft(planned, { setNumber }), planned);
    expect(bad('')).toHaveProperty('setNumber');
    expect(bad('   ')).toHaveProperty('setNumber');
    expect(bad('75 192')).toHaveProperty('setNumber');
    expect(bad('-75192')).toHaveProperty('setNumber');
    expect(bad('7'.repeat(21))).toHaveProperty('setNumber');
    expect(bad('75192-1')).toEqual({});
    expect(bad(' 75192 ')).toEqual({});
  });

  it('needs a name of at most 200 characters', () => {
    const bad = (name: string) => setEditErrors(draft(planned, { name }), planned);
    expect(bad('')).toHaveProperty('name');
    expect(bad('  ')).toHaveProperty('name');
    expect(bad('x'.repeat(201))).toHaveProperty('name');
    expect(bad('x'.repeat(200))).toEqual({});
  });

  it('needs a quantity from 1 to 99 on a purchased set only', () => {
    const bad = (quantity: string) => setEditErrors(draft(ordered, { quantity }), ordered);
    for (const q of ['', '0', '100', '1.5', '-1', 'two']) expect(bad(q)).toHaveProperty('quantity');
    expect(bad('99')).toEqual({});
    // a planned set has no quantity field, so a leftover text is not an error
    expect(setEditErrors(draft(planned, { quantity: 'x' }), planned)).toEqual({});
  });

  it('writes nothing when the draft has an error', () => {
    const p = plan(planned, { name: '', priority: 'high' });
    expect(p.updates).toBeNull();
    expect(p.errors).toHaveProperty('name');
  });

  it('parseQuantity reads whole numbers 1 to 99', () => {
    expect(parseQuantity(' 3 ')).toBe(3);
    expect(parseQuantity('99')).toBe(99);
    expect(parseQuantity('0')).toBeNull();
    expect(parseQuantity('')).toBeNull();
  });
});

describe('the update a save writes', () => {
  it('writes nothing when nothing changed (Save without a change, Cancel)', () => {
    expect(plan(planned).updates).toBeNull();
    expect(plan(ordered).updates).toBeNull();
    // spacing and the case of a known theme are not changes
    expect(plan(planned, { name: '  Millennium Falcon ', theme: 'star wars' }).updates).toBeNull();
  });

  it('writes only the fields that changed, all in one update', () => {
    expect(plan(planned, { priority: 'high' }).updates).toEqual({ priority: 'high' });
    expect(plan(planned, { name: 'Falcon' }).updates).toEqual({ name: 'Falcon' });
    expect(plan(planned, { dealOwn: true, dealValue: 35 }).updates).toEqual({ dealThreshold: 35 });
    expect(
      plan(planned, { priority: 'low', dealOwn: true, dealValue: 10, name: 'Falcon' }).updates
    ).toEqual({ priority: 'low', dealThreshold: 10, name: 'Falcon' });
  });

  it("changes the deal percentage of a set that already has its own, and clears it back to the account's", () => {
    const own = { ...planned, dealThreshold: 35 };
    expect(plan(own, { dealValue: 40 }).updates).toEqual({ dealThreshold: 40 });
    expect(plan(own, { dealOwn: false }).updates).toEqual({ dealThreshold: null });
    expect(plan(own).updates).toBeNull();
    // choosing "own" at the very value the account has is still the set's own percentage
    expect(plan(planned, { dealOwn: true, dealValue: GLOBAL }).updates).toEqual({
      dealThreshold: GLOBAL,
    });
  });

  it('leaves the deal percentage of a purchased set alone, and the quantity of a planned one', () => {
    expect(plan(ordered, { dealOwn: true, dealValue: 50 }).updates).toBeNull();
    expect(plan(planned, { quantity: '5' }).updates).toBeNull();
    expect(plan(ordered, { quantity: '5' }).updates).toEqual({ quantity: 5 });
  });

  it("files a typed theme in the collection's spelling, and '' sends it back to automatic", () => {
    expect(plan(planned, { theme: 'ideas' }, ['IDEAS']).updates).toEqual({ theme: 'IDEAS' });
    expect(plan(planned, { theme: 'Batman' }).updates).toEqual({ theme: 'DC / Batman' });
    expect(plan(planned, { theme: '' }).updates).toEqual({ theme: '' });
  });

  it('keeps the status, price paid and dates out of it', () => {
    const p = plan(ordered, { name: 'Falcon', quantity: '3', priority: 'low' });
    expect(Object.keys(p.updates ?? {}).sort()).toEqual(['name', 'priority', 'quantity']);
  });
});

describe('changing the set number', () => {
  it('re-reads the details: hasFetchedLegoInfo goes back to false, which the card acts on', () => {
    const p = plan(planned, { setNumber: '75192-1' });
    expect(p.differentSet).toBe(false);
    expect(p.updates).toEqual({ setNumber: '75192-1', hasFetchedLegoInfo: false });
    // the details of the same set are kept until the re-read replaces them
    expect(p.updates).not.toHaveProperty('productImage');
    expect(p.updates).not.toHaveProperty('name');
  });

  it('trims the number', () => {
    expect(plan(planned, { setNumber: ' 75193 ' }).updates).toMatchObject({ setNumber: '75193' });
  });

  it('starts a different set over, so the old set details do not stay on the new number', () => {
    const p = plan(planned, { setNumber: '75193' });
    expect(p.differentSet).toBe(true);
    expect(p.updates).toEqual({
      setNumber: '75193',
      hasFetchedLegoInfo: false,
      name: 'Lego Set 75193',
      productImage: null,
      legoUrl: null,
      legoPriceHuf: 0,
      releaseDate: null,
      isTemporary: false,
      legoPriceError: false,
      marketPrices: {},
      minifigures: [],
      minifiguresStatus: {},
      theme: '',
    });
  });

  it('keeps a name and a theme the user typed in the same save', () => {
    const p = plan(planned, { setNumber: '75193', name: 'My Falcon', theme: 'My shelf' });
    expect(p.updates).toMatchObject({ setNumber: '75193', name: 'My Falcon', theme: 'My shelf' });
    expect(p.updates).toMatchObject({ productImage: null, legoPriceHuf: 0 });
  });

  it('keeps the priority, the deal percentage and the quantity through a number change', () => {
    const p = plan({ ...ordered, dealThreshold: 30 }, { setNumber: '75193' });
    expect(p.updates).not.toHaveProperty('priority');
    expect(p.updates).not.toHaveProperty('dealThreshold');
    expect(p.updates).not.toHaveProperty('quantity');
    expect(p.updates).not.toHaveProperty('status');
    expect(p.updates).not.toHaveProperty('orderedPriceHuf');
  });

  it('says what saving will do', () => {
    expect(numberChangeNote('75192', '75192')).toBeNull();
    expect(numberChangeNote('75192', '')).toBeNull();
    expect(numberChangeNote('75192', 'not valid!')).toBeNull();
    expect(numberChangeNote('75192', '75192-1')).toMatch(/reads the set's details again/);
    expect(numberChangeNote('75192', '75193')).toMatch(/different set.*start over/);
  });
});

describe('what the update may carry', () => {
  const everything = [
    plan(planned, { setNumber: '75193', priority: 'high', dealOwn: true, dealValue: 12 }),
    plan(ordered, { setNumber: '75193-1', quantity: '4', theme: 'x' }),
  ];

  it('is only fields the sets update rule lets change', () => {
    const allowed = new Set<string>(SET_UPDATABLE_FIELDS);
    for (const p of everything)
      for (const key of Object.keys(p.updates ?? {})) expect(allowed.has(key), key).toBe(true);
  });

  it('is accepted as a Drive change batch op as well', () => {
    for (const p of everything) {
      const checked = checkOp({ type: 'update', id: planned.id, fields: p.updates });
      expect(checked, JSON.stringify(checked)).toHaveProperty('op');
    }
  });

  it('refuses a set number a Drive batch op may not carry', () => {
    const checked = checkOp({ type: 'update', id: planned.id, fields: { setNumber: 'a b' } });
    expect(checked).toHaveProperty('reason');
  });

  it('can be written under the rules: the rules allow setNumber and keep checking its shape', () => {
    const rules = readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8');
    expect(rules).toMatch(/'theme', 'dealThreshold', 'setNumber'\]\)/);
    expect(rules).toMatch(/data\.setNumber is string && data\.setNumber\.size\(\) <= 20/);
  });
});
