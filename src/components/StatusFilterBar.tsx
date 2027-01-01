import {
  BookOpen,
  LayoutGrid,
  ListTodo,
  PackageCheck,
  ScanBarcode,
  type LucideIcon,
} from 'lucide-react';
import { STATUS_FILTERS, type StatusFilter } from '../lib/statusFilter';

/**
 * The All / Planned / Purchased filter, in the two shapes the layouts need
 * (LT.PHONE.BOTTOM-MENU, the user's ask of 21 Dec 2026: "the all, planned, bought
 * menu at the bottom just like in the case of smakmal on the phone").
 *
 *   StatusFilterSwitch     the segmented control of the page toolbar. Hidden below 768 px.
 *   StatusFilterBottomBar  a bar fixed to the foot of the window, below 768 px only: an icon
 *                          over the word, three equal cells, the active one filled in its colour.
 *
 * LT.PHONE.SETTINGS.MAKE (the user's answer "bottom bar" to where Magazines goes on the phone): the bar can carry a
 * fourth cell, Magazines, lit while the Magazines view shows. The header's Magazines button stays from 768 px up.
 *
 * 768 px is Tailwind's `md`, the same line SmakMal draws between its phone tab bar and its
 * desktop header. The desktop layout and the Chrome app in a PC-sized window never show the
 * bar; the phone never shows the segmented control. Both write the one `filter` state of `App`.
 */

interface Props {
  filter: StatusFilter;
  onChange: (filter: StatusFilter) => void;
}

/** The colours each filter takes when it is the active one (the segmented control's own, kept). */
const ACTIVE: Record<StatusFilter, string> = {
  all: 'bg-lego-blue text-white',
  planned: 'bg-lego-yellow text-black',
  ordered: 'bg-green-500 text-white',
};

const ICONS: Record<StatusFilter, LucideIcon> = {
  all: LayoutGrid,
  planned: ListTodo,
  ordered: PackageCheck,
};

export function StatusFilterSwitch({ filter, onChange }: Props) {
  return (
    <div
      data-status-filter="switch"
      className="max-md:hidden flex items-center gap-2 p-1 bg-white border-2 border-black rounded-lg shadow-[4px_4px_0px_0px_rgba(0,0,0,1)]"
    >
      {STATUS_FILTERS.map((option) => (
        <button
          key={option.id}
          type="button"
          onClick={() => onChange(option.id)}
          aria-pressed={filter === option.id}
          className={`px-4 py-1.5 text-xs font-black uppercase rounded ${filter === option.id ? ACTIVE[option.id] : 'text-gray-500 hover:bg-gray-100'}`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/**
 * Fixed to the foot of the window on a phone, like SmakMal's tab bar: 48 px cells, an icon over a
 * short uppercase word, `max(0.875rem, safe-area-inset-bottom)` below them so a notched phone's
 * home bar does not sit on the labels. The bar is about 4.4 rem tall (more with an inset), so `App`
 * keeps the page and its floating buttons 5.5 rem plus the inset clear of the window's foot below
 * 768 px. Below the modals (z-50), above the page. `filter` null lights no cell: the Deals view
 * (LT.DEALS) keeps the bar, and a tap goes back to the sets on that filter; so do the Settings and Magazines views.
 * The optional magazines prop adds the fourth cell (its own colour, lit while its view shows).
 *
 * LT.SCANNER.MAKE (the user: "it should only be available in the pwa of lego tracker, as a new menu in the bottom bar
 * called Scanner"): the optional scanner prop adds a fifth cell, Scanner. App passes it only on a phone or a tablet
 * (isPhoneDevice, by the device, never the width), so a PC's Chrome app in a narrow window has no Scanner either; the
 * toolbar's switch (the PC layout) never has one. PWA-only by the user's choice: docs/parity/LT.SCANNER-parity.md.
 * Five cells at 320 px leave about 57 px inside a cell, less than "PURCHASED" or "MAGAZINES" takes at 10 px, so below
 * 360 px the words are 9 px with no extra spacing and the gaps are narrower (scripts/scanner-check.cjs measures it).
 */
export function StatusFilterBottomBar({
  filter,
  onChange,
  magazines,
  scanner,
}: {
  filter: StatusFilter | null;
  onChange: (filter: StatusFilter) => void;
  magazines?: { active: boolean; onPress: () => void };
  scanner?: { active: boolean; onPress: () => void };
}) {
  return (
    <nav
      aria-label={
        scanner
          ? 'Sets, magazines and scanner'
          : magazines
            ? 'Sets and magazines'
            : 'Filter sets by status'
      }
      data-status-filter="bar"
      className="md:hidden fixed inset-x-0 bottom-0 z-40 flex items-center gap-1 px-1.5 max-[359px]:gap-0.5 max-[359px]:px-1 pt-1 pb-[max(0.875rem,env(safe-area-inset-bottom))] bg-white border-t-4 border-black shadow-[0_-4px_8px_rgba(0,0,0,0.12)]"
    >
      {STATUS_FILTERS.map((option) => {
        const Icon = ICONS[option.id];
        const on = filter === option.id;
        return (
          <button
            key={option.id}
            type="button"
            data-tab=""
            onClick={() => onChange(option.id)}
            aria-pressed={on}
            className={`flex flex-1 min-w-0 flex-col items-center justify-center gap-[3px] min-h-12 px-0 py-1 rounded-lg border-2 font-black uppercase whitespace-nowrap text-[10px] tracking-[0.01em] max-[359px]:text-[9px] max-[359px]:tracking-normal transition-colors ${on ? `${ACTIVE[option.id]} border-black` : 'border-transparent text-gray-600 active:bg-gray-100'}`}
          >
            <Icon className="shrink-0 size-5" aria-hidden="true" />
            <span>{option.label}</span>
          </button>
        );
      })}
      {magazines && (
        <button
          type="button"
          data-tab=""
          data-tab-magazines=""
          onClick={magazines.onPress}
          aria-pressed={magazines.active}
          className={`flex flex-1 min-w-0 flex-col items-center justify-center gap-[3px] min-h-12 px-0 py-1 rounded-lg border-2 font-black uppercase whitespace-nowrap text-[10px] tracking-[0.01em] max-[359px]:text-[9px] max-[359px]:tracking-normal transition-colors ${magazines.active ? 'bg-lego-red text-white border-black' : 'border-transparent text-gray-600 active:bg-gray-100'}`}
        >
          <BookOpen className="shrink-0 size-5" aria-hidden="true" />
          <span>Magazines</span>
        </button>
      )}
      {scanner && (
        <button
          type="button"
          data-tab=""
          data-tab-scanner=""
          onClick={scanner.onPress}
          aria-pressed={scanner.active}
          className={`flex flex-1 min-w-0 flex-col items-center justify-center gap-[3px] min-h-12 px-0 py-1 rounded-lg border-2 font-black uppercase whitespace-nowrap text-[10px] tracking-[0.01em] max-[359px]:text-[9px] max-[359px]:tracking-normal transition-colors ${scanner.active ? 'bg-black text-white border-black' : 'border-transparent text-gray-600 active:bg-gray-100'}`}
        >
          <ScanBarcode className="shrink-0 size-5" aria-hidden="true" />
          <span>Scanner</span>
        </button>
      )}
    </nav>
  );
}
