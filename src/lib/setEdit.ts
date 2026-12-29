import type { LegoSet, Priority } from '../types';
import { SET_NUMBER_RE } from '../../lib/setNumber';
import { themeKey } from '../../lib/themes';
import { baseSetNumber } from './retiring';
import { dealThresholdUpdate, ownThreshold, thresholdOf } from './deals';
import { priorityUpdate, PRIORITIES } from './priority';
import { themeUpdate } from './theme';

// LT.SET-EDIT: the card's Edit form. Pure (no React, no storage): the form shows a draft, this
// module says what is wrong with it and builds the one update that saves it. Only the fields
// that changed are written, in a single update of the set's document (no extra reads), through
// the same field helpers the card's own pickers use (priorityUpdate, themeUpdate,
// dealThresholdUpdate), so the three paths never disagree about what "changed" means.

/** The sets rule's cap on a name. */
export const NAME_MAX_LENGTH = 200;
/** The sets rule's cap on a set number (the number the API routes accept as well). */
export const SET_NUMBER_MAX_LENGTH = 20;
export const QUANTITY_MIN = 1;
export const QUANTITY_MAX = 99;

/** What the Edit form holds while it is open. Text fields stay text until Save. */
export interface SetEditDraft {
  setNumber: string;
  name: string;
  /** '' means no theme: the next details lookup files the set (the Theme dialog's "Automatic"). */
  theme: string;
  priority: Priority;
  /** The set's own deal percentage (planned sets); false follows the account's global one. */
  dealOwn: boolean;
  dealValue: number;
  /** Purchased sets: how many were bought, as typed. */
  quantity: string;
}

export interface SetEditErrors {
  setNumber?: string;
  name?: string;
  quantity?: string;
}

/** The form's first values: what the set has now. */
export function editDraftOf(
  set: Pick<
    LegoSet,
    'setNumber' | 'name' | 'theme' | 'priority' | 'dealThreshold' | 'quantity' | 'status'
  >,
  global: number
): SetEditDraft {
  const own = ownThreshold(set);
  return {
    setNumber: set.setNumber,
    name: set.name,
    theme: set.theme ?? '',
    priority: PRIORITIES.includes(set.priority) ? set.priority : 'medium',
    dealOwn: own !== null,
    dealValue: thresholdOf(set, global),
    quantity: String(set.quantity && set.quantity > 0 ? set.quantity : 1),
  };
}

/** The whole number typed in the quantity field, or null. */
export function parseQuantity(text: string): number | null {
  const t = text.trim();
  if (!/^\d{1,3}$/.test(t)) return null;
  const n = Number(t);
  return n >= QUANTITY_MIN && n <= QUANTITY_MAX ? n : null;
}

/** What is wrong with the draft, field by field (an empty object when it can be saved). */
export function setEditErrors(draft: SetEditDraft, set: Pick<LegoSet, 'status'>): SetEditErrors {
  const errors: SetEditErrors = {};
  const number = draft.setNumber.trim();
  if (!number) errors.setNumber = 'Type the set number.';
  else if (number.length > SET_NUMBER_MAX_LENGTH)
    errors.setNumber = `A set number has at most ${SET_NUMBER_MAX_LENGTH} characters.`;
  else if (!SET_NUMBER_RE.test(number))
    errors.setNumber = 'Use letters, digits and hyphens only, like 75192 or 75192-1.';

  const name = draft.name.trim();
  if (!name) errors.name = 'Give the set a name.';
  else if (name.length > NAME_MAX_LENGTH)
    errors.name = `A name has at most ${NAME_MAX_LENGTH} characters.`;

  if (set.status === 'ordered' && parseQuantity(draft.quantity) === null)
    errors.quantity = `Quantity is a whole number from ${QUANTITY_MIN} to ${QUANTITY_MAX}.`;
  return errors;
}

/** The name a set carries until a lookup reads the real one (the add form's own). */
export const placeholderName = (setNumber: string): string => `Lego Set ${setNumber}`;

/**
 * What a set's own details are reset to when its number points at a different set: the old
 * set's name, picture, price, figures and shop prices would otherwise stay on the new one,
 * since a details lookup keeps the old value when it finds nothing. The re-read (it starts
 * by itself from `hasFetchedLegoInfo: false`, see SetCard) fills them in again.
 */
function startedOver(setNumber: string): Partial<LegoSet> {
  return {
    name: placeholderName(setNumber),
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
  };
}

/**
 * The sentence the form shows under the number field while it differs from the set's number:
 * what saving will do. Null while the number is unchanged or not a valid number yet.
 */
export function numberChangeNote(current: string, typed: string): string | null {
  const next = typed.trim();
  if (next === current || !SET_NUMBER_RE.test(next)) return null;
  if (baseSetNumber(next) === baseSetNumber(current))
    return `Saving changes the number to ${next} and reads the set's details again.`;
  return `${next} is a different set: its name, picture, prices and figures start over and are read again. The price history of ${current} stays with this card.`;
}

export interface SetEditPlan {
  errors: SetEditErrors;
  /** The one update to write; null when nothing changed or the draft has errors. */
  updates: Partial<LegoSet> | null;
  /** The number points at a different set (not just "75192" to "75192-1"): its details start over. */
  differentSet: boolean;
}

/**
 * The update for a saved form. Cancel never calls it. Changing the number writes
 * `hasFetchedLegoInfo: false`, which makes the card read the set's details again; for a different
 * set (another base number) a field the user did not touch in the same save (name, theme) is
 * reset with the rest of the old set's details instead of keeping the old set's value.
 * `known` is the themes the collection uses (their spelling is reused).
 */
export function planSetEdit(
  set: LegoSet,
  draft: SetEditDraft,
  known: readonly string[] = []
): SetEditPlan {
  const errors = setEditErrors(draft, set);
  if (Object.keys(errors).length > 0) return { errors, updates: null, differentSet: false };

  const number = draft.setNumber.trim();
  const numberChanged = number !== set.setNumber;
  const differentSet = numberChanged && baseSetNumber(number) !== baseSetNumber(set.setNumber);
  const updates: Partial<LegoSet> = {};

  if (numberChanged) {
    updates.setNumber = number;
    updates.hasFetchedLegoInfo = false;
    if (differentSet) Object.assign(updates, startedOver(number));
  }

  // A name left as it was follows a different set (startedOver wrote the placeholder); a typed one is the user's.
  const name = draft.name.trim();
  if (name !== set.name.trim()) updates.name = name;

  Object.assign(updates, priorityUpdate(set, draft.priority));

  const themeTouched = themeKey(draft.theme) !== themeKey(set.theme);
  if (themeTouched) Object.assign(updates, themeUpdate(set, draft.theme, known));

  if (set.status === 'planned') {
    const own = draft.dealOwn ? draft.dealValue : null;
    Object.assign(updates, dealThresholdUpdate(set, own));
  }

  if (set.status === 'ordered') {
    const quantity = parseQuantity(draft.quantity);
    if (quantity !== null && quantity !== (set.quantity && set.quantity > 0 ? set.quantity : 1))
      updates.quantity = quantity;
  }

  return {
    errors,
    updates: Object.keys(updates).length > 0 ? updates : null,
    differentSet,
  };
}
