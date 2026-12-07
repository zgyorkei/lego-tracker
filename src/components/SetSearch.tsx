import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import { Search, X } from 'lucide-react';
import type { LegoSet } from '../types';
import { baseSetNumber } from '../lib/retiring';
import {
  FIGURE_STATUS_LABEL,
  highlight,
  searchSets,
  type FigureHit,
  type RegistryHit,
  type SearchRegistry,
} from '../lib/setSearch';

// The header's set search (docs/proposals/lt-set-search, choice A, the user's
// pick of 1 Dec): a field in the header and a drop list under it with every
// match from every list the app keeps, each with a way to open it. Below the
// lg breakpoint (the phone) the field hides behind a magnifier and the matches
// fill the screen under the header. The matching itself is src/lib/setSearch.ts.

/** The width from which the header has room for the field (Tailwind's lg). */
const WIDE_QUERY = '(min-width: 1024px)';
const subscribeWide = (onChange: () => void) => {
  const mq = window.matchMedia(WIDE_QUERY);
  mq.addEventListener('change', onChange);
  return () => mq.removeEventListener('change', onChange);
};
const isWide = () => window.matchMedia(WIDE_QUERY).matches;
const useWide = () => useSyncExternalStore(subscribeWide, isWide, () => true);

type Entry =
  | { kind: 'set'; key: string; set: LegoSet }
  | { kind: 'registry'; key: string; hit: RegistryHit }
  | { kind: 'figure'; key: string; hit: FigureHit }
  | { kind: 'miss'; key: string };

type Line = { type: 'group'; key: string; label: string } | { type: 'entry'; index: number };

const BADGE =
  'inline-flex items-center text-[9px] font-black uppercase leading-none px-[7px] py-[3px] rounded-full border-[1.5px] border-black whitespace-nowrap';
const BADGE_TONE = {
  planned: 'bg-lego-yellow text-black',
  purchased: 'bg-green-500 text-white',
  registry: 'bg-pink-100 text-black',
  wanted: 'bg-blue-100 text-blue-900',
  got: 'bg-green-100 text-green-800',
  none: 'bg-gray-100 text-black',
} as const;

function Badge({ tone, children }: { tone: keyof typeof BADGE_TONE; children: ReactNode }) {
  return <span className={`${BADGE} ${BADGE_TONE[tone]}`}>{children}</span>;
}

/** The text with the matched word starts marked. */
function Marked({ text, query }: { text: string; query: string }) {
  return (
    <>
      {highlight(text, query).map((seg, i) =>
        seg.on ? <mark key={i}>{seg.text}</mark> : <Fragment key={i}>{seg.text}</Fragment>
      )}
    </>
  );
}

/** The set's picture, or a small brick when there is none (or it fails to load). */
function Thumb({ src }: { src: string | null | undefined }) {
  const [failed, setFailed] = useState(false);
  if (src && !failed) {
    return (
      <img
        src={src}
        alt=""
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className="w-[34px] h-[34px] object-contain flex-none"
      />
    );
  }
  return (
    <svg width="34" height="34" viewBox="0 0 24 24" aria-hidden="true" className="flex-none">
      <rect
        x="2"
        y="10"
        width="20"
        height="10"
        rx="1.5"
        fill="#d1d5db"
        stroke="#000"
        strokeWidth="1.5"
      />
      <rect
        x="5"
        y="6"
        width="5"
        height="4"
        rx="1"
        fill="#d1d5db"
        stroke="#000"
        strokeWidth="1.5"
      />
      <rect
        x="14"
        y="6"
        width="5"
        height="4"
        rx="1"
        fill="#d1d5db"
        stroke="#000"
        strokeWidth="1.5"
      />
    </svg>
  );
}

interface RowProps {
  id: string;
  index: number;
  active: boolean;
  onPick: () => void;
  children: ReactNode;
}

function Row({ id, index, active, onPick, children }: RowProps) {
  return (
    <div
      id={id}
      role="option"
      aria-selected={active}
      data-idx={index}
      // Keep focus in the field, so a click never closes the list before it acts.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onPick}
      className={`flex items-center gap-2.5 px-3 py-2 border-t border-gray-100 cursor-pointer ${
        active ? 'bg-lego-blue/10 shadow-[inset_4px_0_0_var(--theme-blue)]' : 'hover:bg-gray-50'
      }`}
    >
      {children}
    </div>
  );
}

interface SetSearchProps {
  /** Every set the page shows (planned and purchased). */
  sets: readonly LegoSet[];
  /** The user's gift registries; empty where there are none. */
  registries: readonly SearchRegistry[];
  /** The phone's field is open: App hides the logo and the controls meanwhile. */
  compact: boolean;
  onCompactChange: (compact: boolean) => void;
  /** The field got focus (once is enough: App wakes the registry read). */
  onActive: () => void;
  /** An amount in HUF as the page shows prices. */
  formatPrice: (huf: number) => string;
  onOpenSet: (set: LegoSet) => void;
  onOpenChecklist: (set: LegoSet, figureId: string) => void;
  onOpenRegistry: (registryId: string) => void;
  /** Nothing matched: the add form, with the number (or null for a name) and what was typed. */
  onAdd: (num: string | null, query: string) => void;
}

/** The header search field with its drop list. */
export function SetSearch({
  sets,
  registries,
  compact,
  onCompactChange,
  onActive,
  formatPrice,
  onOpenSet,
  onOpenChecklist,
  onOpenRegistry,
  onAdd,
}: SetSearchProps) {
  const [value, setValue] = useState('');
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState(0);
  const wide = useWide();
  const wrap = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const uid = useId();
  const listId = `${uid}-list`;

  const result = useMemo(() => searchSets(value, { sets, registries }), [value, sets, registries]);

  const imageByNumber = useMemo(() => {
    const m = new Map<string, string>();
    for (const s of sets) if (s.productImage) m.set(baseSetNumber(s.setNumber), s.productImage);
    return m;
  }, [sets]);

  // The rows in the order they are shown, and the keyboard's flat list of them.
  const { entries, lines } = useMemo(() => {
    const entries: Entry[] = [];
    const lines: Line[] = [];
    if (!result) return { entries, lines };
    const addGroup = (key: string, label: string, group: Entry[]) => {
      if (group.length === 0) return;
      lines.push({ type: 'group', key, label });
      for (const e of group) {
        lines.push({ type: 'entry', index: entries.length });
        entries.push(e);
      }
    };
    addGroup(
      'planned',
      `Planned (${result.planned.length})`,
      result.planned.map((set) => ({ kind: 'set', key: `p-${set.id}`, set }))
    );
    addGroup(
      'purchased',
      `Purchased (${result.purchased.length})`,
      result.purchased.map((set) => ({ kind: 'set', key: `o-${set.id}`, set }))
    );
    for (const r of result.registries) {
      addGroup(
        `reg-${r.registryId}`,
        `Gift registry: ${r.title || 'Untitled'} (${r.hits.length})`,
        r.hits.map((hit) => ({ kind: 'registry', key: `r-${hit.registryId}-${hit.setId}`, hit }))
      );
    }
    addGroup(
      'figures',
      `Figures in a series checklist (${result.figures.length})`,
      result.figures.map((hit) => ({
        kind: 'figure',
        key: `f-${hit.set.id}-${hit.figure.id}`,
        hit,
      }))
    );
    if (result.notAdded) addGroup('miss', '', [{ kind: 'miss', key: 'miss' }]);
    return { entries, lines };
  }, [result]);

  const active = Math.min(sel, entries.length - 1);
  const shown = open && result !== null;
  const matchCount = entries.filter((e) => e.kind !== 'miss').length;

  // Keep the keyboard's row in view.
  useEffect(() => {
    if (!shown) return;
    const el = listRef.current?.querySelector<HTMLElement>(`[data-idx="${active}"]`);
    if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest' });
  }, [shown, active]);

  // A click outside the field and its list closes the list.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  // The phone's field appears when compact turns on: put the cursor in it.
  useEffect(() => {
    if (compact) inputRef.current?.focus();
  }, [compact]);

  const focusSearch = useCallback(() => {
    if (!wide && !compact) {
      onCompactChange(true);
      return;
    }
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    el.select();
  }, [wide, compact, onCompactChange]);

  // "/" (when not typing) and Ctrl or Cmd+K jump into the field, from anywhere
  // on the page except behind an open dialog.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing =
        !!t &&
        (t.tagName === 'INPUT' ||
          t.tagName === 'TEXTAREA' ||
          t.tagName === 'SELECT' ||
          t.isContentEditable);
      const slash = e.key === '/' && !typing && !e.ctrlKey && !e.metaKey && !e.altKey;
      const cmdK = (e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k';
      if (!slash && !cmdK) return;
      if (document.querySelector('[role="dialog"]')) return;
      e.preventDefault();
      focusSearch();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [focusSearch]);

  const clearAll = () => {
    setValue('');
    setOpen(false);
    setSel(0);
  };

  const finish = () => {
    setOpen(false);
    inputRef.current?.blur();
    onCompactChange(false);
  };

  const activate = (entry: Entry | undefined) => {
    if (!entry || !result) return;
    if (entry.kind === 'set') onOpenSet(entry.set);
    else if (entry.kind === 'registry') onOpenRegistry(entry.hit.registryId);
    else if (entry.kind === 'figure') onOpenChecklist(entry.hit.set, entry.hit.figure.id);
    else onAdd(result.num, result.query);
    finish();
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!result) return;
      if (!open) {
        setOpen(true);
        return;
      }
      const last = entries.length - 1;
      setSel(e.key === 'ArrowDown' ? Math.min(last, active + 1) : Math.max(0, active - 1));
    } else if (e.key === 'Enter') {
      if (e.nativeEvent.isComposing) return;
      e.preventDefault();
      if (result && !open) setOpen(true);
      else activate(entries[active]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      if (!value) {
        inputRef.current?.blur();
        onCompactChange(false);
      } else if (wide && open) {
        // Desktop width: the first Esc closes the list, the next clears the field.
        setOpen(false);
      } else {
        clearAll();
        if (!wide) onCompactChange(false);
      }
    }
  };

  const cancel = () => {
    clearAll();
    inputRef.current?.blur();
    onCompactChange(false);
  };

  const renderEntry = (entry: Entry, index: number) => {
    const id = `${uid}-opt-${index}`;
    const isActive = index === active;
    const pick = () => activate(entry);
    const q = result?.query ?? '';
    const go = (label: string) => (
      <span className="text-[10px] font-black uppercase text-lego-blue whitespace-nowrap">
        {label} &rsaquo;
      </span>
    );
    const body = (
      image: string | null | undefined,
      title: ReactNode,
      sub: ReactNode,
      label: string
    ) => (
      <Row key={entry.key} id={id} index={index} active={isActive} onPick={pick}>
        <Thumb src={image} />
        <div className="flex-1 min-w-0">
          <div className="text-[13px] font-extrabold leading-tight truncate">{title}</div>
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] font-bold text-gray-500">
            {sub}
          </div>
        </div>
        {go(label)}
      </Row>
    );

    if (entry.kind === 'set') {
      const s = entry.set;
      const purchased = s.status === 'ordered';
      return body(
        s.productImage,
        <Marked text={s.name} query={q} />,
        <>
          <Badge tone={purchased ? 'purchased' : 'planned'}>
            {purchased ? 'Purchased' : 'Planned'}
          </Badge>
          <span>
            #<Marked text={s.setNumber} query={q} />
          </span>
          {purchased ? (
            s.orderedPriceHuf ? (
              <span>&middot; paid {formatPrice(s.orderedPriceHuf * (s.quantity || 1))}</span>
            ) : null
          ) : (
            <span>&middot; {s.priority} priority</span>
          )}
        </>,
        'Open'
      );
    }
    if (entry.kind === 'registry') {
      const h = entry.hit;
      return body(
        imageByNumber.get(baseSetNumber(h.setNumber)),
        <Marked text={h.name} query={q} />,
        <>
          <Badge tone="registry">
            {h.reservedBy ? `Reserved by ${h.reservedBy}` : 'Not reserved'}
          </Badge>
          <span>
            #<Marked text={h.setNumber} query={q} />
          </span>
        </>,
        'Open registry'
      );
    }
    if (entry.kind === 'figure') {
      const { set, figure, status } = entry.hit;
      return body(
        figure.image || set.productImage,
        <Marked text={figure.name} query={q} />,
        <>
          <Badge tone={status}>{FIGURE_STATUS_LABEL[status]}</Badge>
          <span>
            {set.name} #{set.setNumber}
          </span>
        </>,
        'Open checklist'
      );
    }
    const num = result?.num ?? null;
    return (
      <div
        key={entry.key}
        id={id}
        role="option"
        aria-selected={isActive}
        data-idx={index}
        onMouseDown={(e) => e.preventDefault()}
        onClick={pick}
        className={`flex items-center gap-3 px-3 py-3.5 bg-amber-50 border-t-2 border-dashed border-amber-500 cursor-pointer ${
          isActive ? 'shadow-[inset_4px_0_0_var(--theme-blue)]' : ''
        }`}
      >
        <div className="flex-1 text-[13px] font-bold text-amber-900">
          {num ? (
            <>
              <b className="text-black">{num}</b> is not in your lists yet.
            </>
          ) : (
            <>
              No set or figure called <b className="text-black">{q}</b> in your lists.
            </>
          )}
        </div>
        <span className="px-3 py-2 border-2 border-black rounded-lg bg-lego-red text-white font-black text-[11px] uppercase shadow-[3px_3px_0_#000] whitespace-nowrap">
          {num ? `Add ${num}` : 'Add a set'}
        </span>
      </div>
    );
  };

  return (
    <div
      ref={wrap}
      className={`set-search ml-auto lg:ml-4 lg:mr-4 lg:flex-1 lg:min-w-[180px] lg:max-w-[420px] lg:relative ${
        compact ? 'min-w-0 max-lg:flex-1' : 'max-lg:flex-none'
      }`}
    >
      {!compact && (
        <button
          type="button"
          onClick={() => onCompactChange(true)}
          className="lg:hidden p-2 rounded-full bg-black/5 hover:bg-black/10 transition-colors flex"
          aria-label="Search your sets"
          title="Search your sets"
        >
          <Search size={20} />
        </button>
      )}
      <div
        className={`set-search-field items-center gap-2 bg-white border-2 border-black rounded-lg px-2.5 h-[38px] ${
          compact ? 'flex' : 'hidden lg:flex'
        }`}
      >
        <Search size={16} strokeWidth={2.6} className="flex-none" aria-hidden="true" />
        <input
          ref={inputRef}
          type="search"
          role="combobox"
          aria-expanded={shown}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={shown && active >= 0 ? `${uid}-opt-${active}` : undefined}
          aria-label="Search your sets by name or number"
          placeholder="Search your sets: name or number"
          autoComplete="off"
          spellCheck={false}
          enterKeyHint="search"
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setOpen(true);
            setSel(0);
          }}
          onFocus={() => {
            onActive();
            if (value) setOpen(true);
          }}
          onKeyDown={onKeyDown}
          className="flex-1 min-w-0 bg-transparent border-0 outline-none font-bold text-sm placeholder:text-gray-400 placeholder:font-semibold"
        />
        {value ? (
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              clearAll();
              inputRef.current?.focus();
            }}
            className="flex-none p-0.5 text-gray-500 hover:text-black"
            aria-label="Clear search"
            title="Clear search"
          >
            <X size={16} strokeWidth={3} />
          </button>
        ) : (
          <kbd className="max-lg:hidden flex-none min-w-[18px] px-1.5 py-px border-[1.5px] border-black border-b-[3px] rounded-[5px] bg-white text-[11px] font-bold font-mono text-center">
            /
          </kbd>
        )}
        <button
          type="button"
          onClick={cancel}
          className="lg:hidden flex-none text-xs font-black uppercase px-0.5"
        >
          Cancel
        </button>
      </div>
      <div role="status" aria-live="polite" className="sr-only">
        {shown ? (matchCount > 0 ? `${matchCount} matches` : 'No matches in your lists') : ''}
      </div>
      {shown && (
        <div
          ref={listRef}
          id={listId}
          role="listbox"
          aria-label="Matches"
          className="absolute left-0 right-0 top-full z-40 bg-white border-black border-b-2 overflow-y-auto overscroll-contain max-lg:h-[calc(100dvh-4.5rem)] lg:mt-2 lg:border-2 lg:rounded-[10px] lg:shadow-[6px_6px_0_0_#000] lg:max-h-[440px] text-left"
        >
          {lines.map((line) =>
            line.type === 'group' ? (
              line.label ? (
                <div
                  key={line.key}
                  role="presentation"
                  className="px-3 pt-[7px] pb-[5px] text-[10px] font-black uppercase tracking-[0.06em] text-gray-500 bg-gray-50 border-t border-gray-200 first:border-t-0"
                >
                  {line.label}
                </div>
              ) : null
            ) : (
              renderEntry(entries[line.index], line.index)
            )
          )}
          <div
            role="presentation"
            className="max-lg:hidden flex gap-3 px-3 py-[7px] text-[10px] font-bold text-gray-500 bg-gray-50 border-t border-gray-200"
          >
            <span>&uarr; &darr; move</span>
            <span>Enter open</span>
            <span>Esc close</span>
          </div>
        </div>
      )}
    </div>
  );
}
