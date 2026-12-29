import { useId, useState, type FormEvent } from 'react';
import { motion } from 'motion/react';
import type { LegoSet, PriceSource } from '../types';
import { THEME_MAX_LENGTH } from '../../lib/themes';
import { Modal } from './Modal';
import { PriorityPicker } from './PriorityPicker';
import { DealStepper } from './DealThreshold';
import { dealHint } from '../lib/deals';
import { dealSaveError } from '../lib/dealSaveError';
import {
  NAME_MAX_LENGTH,
  QUANTITY_MAX,
  QUANTITY_MIN,
  SET_NUMBER_MAX_LENGTH,
  editDraftOf,
  numberChangeNote,
  planSetEdit,
  setEditErrors,
  type SetEditDraft,
  type SetEditErrors,
} from '../lib/setEdit';

// LT.SET-EDIT: the card's Edit form. One entry on every set (the pencil beside the refresh and
// remove buttons, the same on the phone and the PC layout) opens it with the set's current
// values: number, name, theme, priority, the deal percentage (planned sets: the account's or the
// set's own) and the quantity (purchased sets). Save writes only what changed, in one update.

const FIELD =
  'w-full bg-gray-100 border-2 border-black p-2.5 rounded-lg font-bold text-sm placeholder:text-gray-400 focus:outline-none focus:ring-4 focus:ring-lego-yellow';
const LABEL = 'block text-[11px] font-black uppercase tracking-wider text-gray-700 mb-1';
const ERROR = 'mt-1 text-xs font-bold text-red-600';

interface ViewProps {
  set: LegoSet;
  draft: SetEditDraft;
  errors: SetEditErrors;
  global: number;
  themes: readonly string[];
  priceSources: PriceSource[];
  /** Prefix of the field ids (one dialog open at a time, but a card list has many cards). */
  idPrefix: string;
  onChange: (patch: Partial<SetEditDraft>) => void;
  onCancel: () => void;
  onSubmit: () => void;
}

/**
 * The form itself, hook-free markup (the dialog keeps the draft), so its behaviour is tested by
 * calling it, like ThemePickerView.
 */
export function SetEditFormView({
  set,
  draft,
  errors,
  global,
  themes,
  priceSources,
  idPrefix,
  onChange,
  onCancel,
  onSubmit,
}: ViewProps) {
  const id = (name: string) => `${idPrefix}-${name}`;
  const note = numberChangeNote(set.setNumber, draft.setNumber);
  const hint = dealHint(set, priceSources, global, draft.dealOwn ? draft.dealValue : null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSubmit();
  };
  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      <div>
        <label htmlFor={id('number')} className={LABEL}>
          Set number
        </label>
        <input
          id={id('number')}
          type="text"
          value={draft.setNumber}
          maxLength={SET_NUMBER_MAX_LENGTH}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          aria-invalid={errors.setNumber ? true : undefined}
          aria-describedby={errors.setNumber || note ? id('number-note') : undefined}
          onChange={(e) => onChange({ setNumber: e.target.value })}
          className={FIELD}
        />
        {(errors.setNumber || note) && (
          <p
            id={id('number-note')}
            role={errors.setNumber ? 'alert' : 'status'}
            className={errors.setNumber ? ERROR : 'mt-1 text-xs font-bold text-gray-600'}
          >
            {errors.setNumber ?? note}
          </p>
        )}
      </div>

      <div>
        <label htmlFor={id('name')} className={LABEL}>
          Name
        </label>
        <input
          id={id('name')}
          type="text"
          value={draft.name}
          maxLength={NAME_MAX_LENGTH}
          autoComplete="off"
          aria-invalid={errors.name ? true : undefined}
          aria-describedby={errors.name ? id('name-error') : undefined}
          onChange={(e) => onChange({ name: e.target.value })}
          className={FIELD}
        />
        {errors.name && (
          <p id={id('name-error')} role="alert" className={ERROR}>
            {errors.name}
          </p>
        )}
      </div>

      <div>
        <label htmlFor={id('theme')} className={LABEL}>
          Theme
        </label>
        <input
          id={id('theme')}
          type="text"
          value={draft.theme}
          maxLength={THEME_MAX_LENGTH}
          list={id('themes')}
          autoComplete="off"
          placeholder="Automatic (from Brickset)"
          onChange={(e) => onChange({ theme: e.target.value })}
          className={FIELD}
        />
        <datalist id={id('themes')}>
          {themes.map((t) => (
            <option key={t} value={t} />
          ))}
        </datalist>
        <p className="mt-1 text-xs font-bold text-gray-500">
          Leave it empty and the next details lookup files the set under Brickset&apos;s theme.
        </p>
      </div>

      <div>
        <span className={LABEL}>Priority</span>
        <PriorityPicker
          value={draft.priority}
          onChange={(priority) => onChange({ priority })}
          label="Priority"
        />
      </div>

      {set.status === 'planned' && (
        <fieldset className="border-0 p-0 m-0">
          <legend className={LABEL}>Deal percentage</legend>
          <div className="flex flex-col gap-2" role="radiogroup" aria-label="Deal percentage">
            <label className="flex items-center gap-2 font-bold text-sm cursor-pointer">
              <input
                type="radio"
                name={id('deal')}
                checked={!draft.dealOwn}
                onChange={() => onChange({ dealOwn: false })}
              />
              Use the global percentage <b>{global}%</b>
            </label>
            <label className="flex flex-wrap items-center gap-2 font-bold text-sm cursor-pointer">
              <input
                type="radio"
                name={id('deal')}
                checked={draft.dealOwn}
                onChange={() => onChange({ dealOwn: true })}
              />
              This set only:
              <DealStepper
                value={draft.dealValue}
                onChange={(n) => onChange({ dealValue: n, dealOwn: true })}
                label="this set's own percentage"
                own={draft.dealOwn}
              />
            </label>
          </div>
          <p
            role="status"
            className={`mt-2 text-xs font-bold rounded-lg px-3 py-2 border-2 ${hint.deal ? 'bg-green-50 border-green-600 text-green-800' : 'bg-gray-50 border-gray-300 text-gray-600'}`}
          >
            {hint.text}
          </p>
        </fieldset>
      )}

      {set.status === 'ordered' && (
        <div>
          <label htmlFor={id('quantity')} className={LABEL}>
            Quantity bought
          </label>
          <input
            id={id('quantity')}
            type="text"
            inputMode="numeric"
            value={draft.quantity}
            maxLength={3}
            autoComplete="off"
            aria-invalid={errors.quantity ? true : undefined}
            aria-describedby={errors.quantity ? id('quantity-error') : undefined}
            onChange={(e) => onChange({ quantity: e.target.value })}
            className={`${FIELD} max-w-[8rem]`}
          />
          {errors.quantity ? (
            <p id={id('quantity-error')} role="alert" className={ERROR}>
              {errors.quantity}
            </p>
          ) : (
            <p className="mt-1 text-xs font-bold text-gray-500">
              {QUANTITY_MIN} to {QUANTITY_MAX}. The price paid and the date stay as recorded.
            </p>
          )}
        </div>
      )}

      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="font-black text-xs uppercase bg-gray-100 hover:bg-gray-200 text-gray-700 py-3 rounded"
        >
          Cancel
        </button>
        <button
          type="submit"
          className="font-black text-xs uppercase bg-lego-blue hover:brightness-110 text-white py-3 rounded border-2 border-black"
        >
          Save
        </button>
      </div>
    </form>
  );
}

interface DialogProps {
  set: LegoSet;
  global: number;
  /** The themes the collection uses (offered while typing a theme). */
  themes: readonly string[];
  priceSources?: PriceSource[];
  onClose: () => void;
  onUpdate: (id: string, updates: Partial<LegoSet>) => Promise<void>;
  /** Told when the save is refused (a sentence), and null when a new save starts. */
  onError?: (message: string | null) => void;
}

const NO_SOURCES: PriceSource[] = [];

/**
 * The Edit dialog. Cancel (the button, Escape, the backdrop) leaves the set as it was; Save checks
 * the form, writes the changed fields in one update (planSetEdit) and closes. A save with nothing
 * changed writes nothing. A refused save is said on the card (`onError`), since the dialog is
 * gone by then.
 */
export function SetEditDialog({
  set,
  global,
  themes,
  priceSources = NO_SOURCES,
  onClose,
  onUpdate,
  onError,
}: DialogProps) {
  const [draft, setDraft] = useState<SetEditDraft>(() => editDraftOf(set, global));
  const [errors, setErrors] = useState<SetEditErrors>({});
  const idPrefix = useId();

  const save = () => {
    const found = setEditErrors(draft, set);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    const { updates } = planSetEdit(set, draft, themes);
    onClose();
    if (!updates) return;
    onError?.(null);
    // useSets only shows its error when the list is empty, so a refused save has to be said here.
    onUpdate(set.id, updates).catch((err: unknown) => {
      onError?.(
        dealSaveError(err, 'the changes to this set', false, 'setNumber and dealThreshold')
      );
    });
  };

  return (
    <Modal onClose={onClose} label={`Edit ${set.name}`}>
      <motion.div
        initial={{ scale: 0.95 }}
        animate={{ scale: 1 }}
        exit={{ scale: 0.95 }}
        className="bg-white rounded-xl shadow-2xl p-6 w-[calc(100vw-2rem)] max-w-md max-h-[calc(100dvh-2rem)] overflow-y-auto relative border-4 border-black"
      >
        <h2 className="text-lg font-black text-gray-900 uppercase text-center">Edit set</h2>
        <p className="text-sm text-gray-500 font-bold mb-4 mt-1 text-center truncate">
          {set.name} ({set.setNumber})
        </p>
        <SetEditFormView
          set={set}
          draft={draft}
          errors={errors}
          global={global}
          themes={themes}
          priceSources={priceSources}
          idPrefix={idPrefix}
          onChange={(patch) => {
            setDraft((d) => ({ ...d, ...patch }));
            // A field's message goes once the user starts putting it right.
            setErrors((e) => {
              const next: Record<string, string | undefined> = { ...e };
              for (const key of Object.keys(patch)) delete next[key];
              return next;
            });
          }}
          onCancel={onClose}
          onSubmit={save}
        />
      </motion.div>
    </Modal>
  );
}
