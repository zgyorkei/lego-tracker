import { useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowLeft, PiggyBank, Tag } from 'lucide-react';
import type { LegoSet, PriceSource } from '../types';
import { ALL_THEMES, NO_THEME, themeOptionLabel, type ThemeSelectOptions } from '../../lib/themes';
import { leftOutNote, pctLabel, type DealLists } from '../lib/deals';
import { DealStepper, DealThresholdDialog } from './DealThreshold';

interface Props {
  lists: DealLists;
  /** The account's global percentage and its setter (useDealThreshold). */
  threshold: number;
  onThreshold: (value: number) => void;
  thresholdError: string | null;
  /** The same theme choice as the sets list's (App's themeFilter). */
  themeChoice: string;
  onThemeChoice: (theme: string) => void;
  themeOptions: ThemeSelectOptions;
  loading: boolean;
  readOnly: boolean;
  priceSources: PriceSource[];
  onUpdate: (id: string, updates: Partial<LegoSet>) => Promise<void>;
  formatPrice: (priceHuf: number) => string;
  /** The set's card, as the sets list draws it (with the deal chip shown). */
  renderSet: (set: LegoSet) => ReactNode;
  onBack: () => void;
}

/**
 * LT.DEALS (the user's pick A from docs/proposals/themes-deals/): a view of its
 * own from the header's Deals button, like Magazines. The planned sets whose
 * lowest tracked price is at least their percentage below lego.com, each with a
 * red flag; the global percentage is the stepper on the view's bar. Below: how
 * many sets could not be compared, the near misses, and what the purchased sets
 * saved against lego.com (no alerts for those, the user's answer 2). Works on
 * the sets as loaded: no read of its own.
 *
 * LT.DEALS.PRICE-ORDER: the deals come lowest price first, the rest ascending
 * (`compareDeals`), drawn in a grid (one column below 768 px, two from there), not
 * in CSS columns: columns fill the left one top to bottom before the right, so the
 * lowest price first would read down the left and then jump. A grid reads row by row,
 * left to right, the lowest price top left, and the DOM order is the reading order.
 * `items-start` keeps each card its own height (no stretching to the row's tallest).
 */
export function DealsView({
  lists,
  threshold,
  onThreshold,
  thresholdError,
  themeChoice,
  onThemeChoice,
  themeOptions,
  loading,
  readOnly,
  priceSources,
  onUpdate,
  formatPrice,
  renderSet,
  onBack,
}: Props) {
  const [changing, setChanging] = useState<LegoSet | null>(null);
  // A refused save of one set's own percentage (LT.DEAL-SAVE-PHONE): the dialog has closed by then.
  const [setSaveError, setSetSaveError] = useState<string | null>(null);
  const note = leftOutNote(lists);
  const themed = themeChoice !== ALL_THEMES;

  return (
    <section aria-label="Deals">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 mb-4 bg-white border-2 border-black rounded-lg px-3 py-2 shadow-[4px_4px_0px_0px_rgba(0,0,0,1)]">
        <button
          type="button"
          onClick={onBack}
          className="flex-none flex items-center gap-1.5 px-3 py-1.5 bg-gray-100 hover:bg-gray-200 border-2 border-black rounded font-black text-[10px] uppercase"
        >
          <ArrowLeft size={14} aria-hidden="true" /> Sets
        </button>
        <h2 className="flex items-center gap-1.5 font-black uppercase text-sm text-red-600">
          <Tag size={16} aria-hidden="true" /> Deals
        </h2>
        <span className="flex items-center gap-2 text-xs font-bold text-gray-600">
          at least
          <DealStepper value={threshold} onChange={onThreshold} label="global deal percentage" />
          below lego.com
        </span>
        <span className="sm:ml-auto text-xs font-black uppercase text-gray-500" role="status">
          {lists.deals.length} of {lists.planned} planned
          {lists.best !== null ? `, best ${pctLabel(lists.best)}` : ''}
        </span>
      </div>
      {thresholdError && (
        <p role="alert" className="mb-3 text-xs font-bold text-red-600">
          {thresholdError}
        </p>
      )}
      {setSaveError && (
        <p role="alert" className="mb-3 text-xs font-bold text-red-600">
          {setSaveError}{' '}
          <button
            type="button"
            onClick={() => setSetSaveError(null)}
            className="underline font-black uppercase"
          >
            Dismiss
          </button>
        </p>
      )}

      {(themeOptions.themes.length > 0 || themed) && (
        <div className="mb-6">
          <select
            aria-label="Filter deals by theme"
            value={themeChoice}
            onChange={(e) => onThemeChoice(e.target.value)}
            className="px-3 py-2 text-xs font-black uppercase rounded-lg border-2 border-black shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] bg-white cursor-pointer hover:bg-gray-50 focus:outline-none max-w-full max-md:w-full"
          >
            <option value={ALL_THEMES}>All themes</option>
            {themeOptions.themes.map((t) => (
              <option key={t.theme} value={t.theme}>
                {themeOptionLabel(t)}
              </option>
            ))}
            {(themeOptions.withoutTheme > 0 || themeChoice === NO_THEME) && (
              <option value={NO_THEME}>No theme yet ({themeOptions.withoutTheme})</option>
            )}
          </select>
        </div>
      )}

      {loading ? (
        <p className="py-16 text-center font-black uppercase text-gray-400 animate-pulse tracking-widest text-sm">
          Building bricks...
        </p>
      ) : lists.deals.length ? (
        <div data-deals-grid className="grid grid-cols-1 md:grid-cols-2 items-start gap-x-6">
          <AnimatePresence mode="popLayout">
            {lists.deals.map((d) => (
              <div key={d.set.id} data-deal-set={d.set.id} className="mb-6 deal-card">
                {/* Fades with the card when it leaves the list (a stepper or theme change). */}
                <motion.span
                  className="deal-flag"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0, transition: { duration: 0.1 } }}
                  aria-label={`${pctLabel(d.discount)} against lego.com`}
                >
                  {pctLabel(d.discount)}
                </motion.span>
                {renderSet(d.set)}
              </div>
            ))}
          </AnimatePresence>
        </div>
      ) : (
        <div className="flex flex-col items-center justify-center py-14 px-4 bg-gray-50 border-4 border-dashed border-gray-200 rounded-2xl text-center">
          <Tag size={40} className="text-gray-300 mb-3" aria-hidden="true" />
          <p className="text-gray-500 font-black uppercase tracking-wide text-sm">No deals yet</p>
          <p className="text-gray-400 font-bold text-sm mt-2 max-w-md">
            No planned set{themed ? ' of this theme' : ''} is at least its percentage below
            lego.com. Lower the global percentage above, or give a set its own percentage.
          </p>
        </div>
      )}

      {!loading && note && <p className="mt-2 text-xs font-bold text-gray-500">{note}</p>}

      {!loading && lists.near.length > 0 && (
        <div className="mt-6 bg-white border-2 border-black rounded-lg p-4">
          <h3 className="font-black uppercase text-xs mb-2">Close, not yet</h3>
          <ul className="flex flex-col gap-1.5">
            {lists.near.map((d) => (
              <li
                key={d.set.id}
                className="text-sm font-semibold text-gray-700 flex flex-wrap gap-x-2"
              >
                <span>
                  <b className="text-gray-900">{d.set.name}</b> ({d.set.setNumber}):{' '}
                  {pctLabel(d.discount)}, needs {d.threshold}%{d.own ? ' (its own)' : ''}
                </span>
                {!readOnly && (
                  <button
                    type="button"
                    onClick={() => setChanging(d.set)}
                    className="text-blue-600 hover:underline font-black text-xs uppercase"
                    aria-label={`Change the deal percentage of ${d.set.name}`}
                  >
                    Change
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {!loading && (lists.purchased.length > 0 || lists.purchasedLeftOut > 0) && (
        <div className="mt-6 bg-white border-4 border-green-500 rounded-lg p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
            <h3 className="flex items-center gap-1.5 font-black uppercase text-xs">
              <PiggyBank size={16} aria-hidden="true" className="text-green-600" /> Purchased: saved
              against lego.com
            </h3>
            {lists.purchased.length > 0 && (
              <p
                className={`font-black text-sm ${lists.savedTotalHuf < 0 ? 'text-red-600' : 'text-green-700'}`}
              >
                Total {formatPrice(lists.savedTotalHuf)}
              </p>
            )}
          </div>
          {lists.purchased.length > 0 && (
            <ul className="divide-y divide-gray-100">
              {lists.purchased.map((p) => (
                <li
                  key={p.set.id}
                  className="py-2 flex flex-wrap items-baseline justify-between gap-x-3 text-sm"
                >
                  <span className="font-semibold text-gray-700 min-w-0">
                    <b className="text-gray-900">{p.set.name}</b> ({p.set.setNumber})
                    {(p.set.quantity || 1) > 1 ? ` x${p.set.quantity}` : ''}
                  </span>
                  <span className="text-xs font-bold text-gray-500">
                    paid {formatPrice(p.set.orderedPriceHuf ?? 0)}, lego.com{' '}
                    {formatPrice(p.set.legoPriceHuf)}:{' '}
                    <b className={p.savedHuf < 0 ? 'text-red-600' : 'text-green-700'}>
                      {p.savedHuf < 0 ? 'cost ' : 'saved '}
                      {formatPrice(Math.abs(p.savedTotalHuf))} ({Math.abs(p.discount).toFixed(1)}%)
                    </b>
                  </span>
                </li>
              ))}
            </ul>
          )}
          {lists.purchasedLeftOut > 0 && (
            <p className="mt-2 text-xs font-bold text-gray-500">
              Left out: {lists.purchasedLeftOut} purchased{' '}
              {lists.purchasedLeftOut === 1 ? 'set has' : 'sets have'} no lego.com price or no price
              paid.
            </p>
          )}
        </div>
      )}

      <AnimatePresence>
        {changing && !readOnly && (
          <DealThresholdDialog
            set={changing}
            global={threshold}
            priceSources={priceSources}
            onClose={() => setChanging(null)}
            onUpdate={onUpdate}
            onError={setSetSaveError}
          />
        )}
      </AnimatePresence>
    </section>
  );
}
