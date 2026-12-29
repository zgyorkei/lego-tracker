import { useEffect, useId, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { Pin } from 'lucide-react';
import type { LegoSet, PriceSource } from '../types';
import { Modal } from './Modal';
import {
  DEAL_THRESHOLD_MAX,
  DEAL_THRESHOLD_MIN,
  clampThreshold,
  dealHint,
  dealThresholdUpdate,
  ownThreshold,
  parseTypedThreshold,
  typedNumber,
} from '../lib/deals';
import { dealSaveError } from '../lib/dealSaveError';

// LT.DEALS (the user's pick A from docs/proposals/themes-deals/, answer 8: a
// stepper in 1 point steps from 1 to 90 that can also be typed in). The chip on
// a card, the stepper, and the dialog for one set's own percentage.

interface StepperProps {
  value: number;
  onChange: (value: number) => void;
  label: string;
  /** Violet, for a set's own percentage. */
  own?: boolean;
  disabled?: boolean;
}

/**
 * Minus, a number that can be typed, plus. A typed number counts as soon as it
 * is a whole number from 1 to 90; anything else is put right on blur.
 */
export function DealStepper({
  value,
  onChange,
  label,
  own = false,
  disabled = false,
}: StepperProps) {
  const [draft, setDraft] = useState(String(value));
  const editing = useRef(false);
  // A change from outside (the plus button, another device) shows unless the user is typing.
  useEffect(() => {
    if (!editing.current) setDraft(String(value));
  }, [value]);

  // The field is text, not type="number" (LT.DEAL-SAVE-PHONE): a number field hands back "" for
  // what a phone keyboard leaves in it ("12,", a pasted "30%"), and the controlled field then
  // wipes the digits being typed. parseTypedThreshold reads what a phone types.
  const typed = (text: string) => {
    setDraft(text);
    const n = parseTypedThreshold(text);
    if (n !== null && n !== value) onChange(n);
  };
  const settle = () => {
    editing.current = false;
    const number = typedNumber(draft);
    const next = number === null ? value : clampThreshold(number, value);
    setDraft(String(next));
    if (next !== value) onChange(next);
  };
  const step = (delta: number) => {
    const next = clampThreshold(value + delta, value);
    setDraft(String(next));
    if (next !== value) onChange(next);
  };

  return (
    <span className={`deal-stepper${own ? ' deal-stepper-own' : ''}`}>
      <button
        type="button"
        onClick={() => step(-1)}
        disabled={disabled || value <= DEAL_THRESHOLD_MIN}
        aria-label={`Lower ${label}`}
        title="Lower"
      >
        -
      </button>
      <input
        type="text"
        inputMode="numeric"
        enterKeyHint="done"
        autoComplete="off"
        maxLength={6}
        value={draft}
        disabled={disabled}
        aria-label={label}
        onFocus={() => {
          editing.current = true;
        }}
        onChange={(e) => typed(e.target.value)}
        onBlur={settle}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        }}
      />
      <span className="deal-stepper-unit" aria-hidden="true">
        %
      </span>
      <button
        type="button"
        onClick={() => step(1)}
        disabled={disabled || value >= DEAL_THRESHOLD_MAX}
        aria-label={`Raise ${label}`}
        title="Higher"
      >
        +
      </button>
    </span>
  );
}

interface ChipProps {
  /** The set's own percentage, or null when it follows the global one. */
  own: number | null;
  global: number;
  /** Opens the dialog; without it (Demo Mode) the chip is a plain label. */
  onOpen?: () => void;
}

/** "Global 20%", or "Own 10%" (violet, pinned) with the global one in small print. */
export function DealChip({ own, global, onOpen }: ChipProps) {
  const body =
    own !== null ? (
      <>
        <Pin size={10} aria-hidden="true" />
        Own {own}% <small>global {global}%</small>
      </>
    ) : (
      <>Global {global}%</>
    );
  const className = `deal-chip${own !== null ? ' deal-chip-own' : ''}`;
  const what =
    own !== null
      ? `Deal at ${own}%, this set's own percentage (the global one is ${global}%)`
      : `Deal at the global ${global}%`;
  if (!onOpen)
    return (
      <span className={className} title={what}>
        {body}
      </span>
    );
  return (
    <button
      type="button"
      onClick={onOpen}
      className={className}
      title="The deal percentage for this set"
      aria-label={`${what}, change`}
      aria-haspopup="dialog"
    >
      {body}
    </button>
  );
}

interface DialogProps {
  set: LegoSet;
  global: number;
  priceSources?: PriceSource[];
  onClose: () => void;
  onUpdate: (id: string, updates: Partial<LegoSet>) => Promise<void>;
  /** Told when the save is refused (a sentence), and null when a new save starts (LT.DEAL-SAVE-PHONE). */
  onError?: (message: string | null) => void;
}

const NO_SOURCES: PriceSource[] = [];

/**
 * One set's deal percentage: the global one, or its own (which overrides the
 * global one for this set only and can be cleared again). Says at once whether
 * the set then shows in Deals. Save writes only a change (dealThresholdUpdate).
 */
export function DealThresholdDialog({
  set,
  global,
  priceSources = NO_SOURCES,
  onClose,
  onUpdate,
  onError,
}: DialogProps) {
  const current = ownThreshold(set);
  const [mode, setMode] = useState<'global' | 'own'>(current === null ? 'global' : 'own');
  const [value, setValue] = useState<number>(current ?? global);
  const name = useId();
  const hint = dealHint(set, priceSources, global, mode === 'own' ? value : null);

  const save = () => {
    onClose();
    const updates = dealThresholdUpdate(set, mode === 'own' ? value : null);
    if (!updates) return;
    onError?.(null);
    // useSets only shows its error when the list is empty, so a refused save has to be said here.
    onUpdate(set.id, updates).catch((err: unknown) => {
      onError?.(dealSaveError(err, "this set's deal percentage"));
    });
  };

  return (
    <Modal onClose={onClose} label={`Deal percentage of ${set.name}`}>
      <motion.div
        initial={{ scale: 0.95 }}
        animate={{ scale: 1 }}
        exit={{ scale: 0.95 }}
        className="bg-white rounded-xl shadow-2xl p-6 w-full max-w-sm relative border-4 border-black"
      >
        <h2 className="text-lg font-black text-gray-900 uppercase text-center">Deal percentage</h2>
        <p className="text-sm text-gray-500 font-bold mb-4 mt-1 text-center truncate">
          {set.name} ({set.setNumber})
        </p>
        <div className="flex flex-col gap-3" role="radiogroup" aria-label="Deal percentage">
          <label className="flex items-center gap-2 font-bold text-sm cursor-pointer">
            <input
              type="radio"
              name={name}
              checked={mode === 'global'}
              onChange={() => setMode('global')}
            />
            Use the global percentage <b>{global}%</b>
          </label>
          <label className="flex flex-wrap items-center gap-2 font-bold text-sm cursor-pointer">
            <input
              type="radio"
              name={name}
              checked={mode === 'own'}
              onChange={() => setMode('own')}
            />
            This set only:
            <DealStepper
              value={value}
              onChange={(n) => {
                setValue(n);
                setMode('own');
              }}
              label="this set's own percentage"
              own={mode === 'own'}
            />
          </label>
        </div>
        <p
          role="status"
          className={`mt-4 text-xs font-bold rounded-lg px-3 py-2 border-2 ${hint.deal ? 'bg-green-50 border-green-600 text-green-800' : 'bg-gray-50 border-gray-300 text-gray-600'}`}
        >
          {hint.text}
        </p>
        <div className="mt-4 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={onClose}
            className="font-black text-xs uppercase bg-gray-100 hover:bg-gray-200 text-gray-700 py-3 rounded"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={save}
            className="font-black text-xs uppercase bg-lego-blue hover:brightness-110 text-white py-3 rounded border-2 border-black"
          >
            Save
          </button>
        </div>
      </motion.div>
    </Modal>
  );
}
