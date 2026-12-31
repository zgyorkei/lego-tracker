import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { ArrowLeft, BellRing, Check, ExternalLink, Info, Star } from 'lucide-react';
import type { ExchangeRates } from '../lib/currency';
import {
  availabilityLabel,
  brickBudgetLink,
  coverUrl,
  firstSeenLine,
  issueName,
  issueNumberLine,
  issueNumberText,
  keptInLine,
  magazineShelves,
  priceLine,
  readLine,
  sectionOf,
  shelfCountParts,
  spineLabel,
  spineState,
  type MagazineIssue,
  type Shelf,
} from '../lib/magazines';
import type { MagazinesState } from '../hooks/useMagazines';
import { onPhoneDevice } from '../lib/device';
import { emptyMagazinesNote } from '../lib/magazineSource';

// LT.MAGAZINES.MAKE: the Magazines view, the user's final pick of 17 Dec 2026: design D only
// (docs/design/magazines/d.html), its own view from the header's Magazines button, one shelf per series, a spine per
// issue. Read-only: BrickBudget owns wanted, bought and copies; a spine shows them and the detail panel links to
// BrickBudget's page of the issue.

/**
 * A cover from this PC's service. An https page may not load an image from 127.0.0.1 as an <img> source (the
 * service refuses a cross-site request without an Origin, and the browser guards its private network), so the cover
 * is fetched with CORS and shown from a blob. Kept for the page's life.
 */
const covers = new Map<string, Promise<string | null>>();
function useCover(id: string, on: boolean): string | null {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (!on || typeof URL.createObjectURL !== 'function') return;
    let alive = true;
    let p = covers.get(id);
    if (!p) {
      p = fetch(coverUrl(id))
        .then((r) =>
          r.ok && (r.headers.get('content-type') ?? '').startsWith('image/') ? r.blob() : null
        )
        .then((b) => (b ? URL.createObjectURL(b) : null))
        .catch(() => null);
      covers.set(id, p);
    }
    void p.then((url) => {
      if (alive) setSrc(url);
    });
    return () => {
      alive = false;
    };
  }, [id, on]);
  return on ? src : null;
}

/** Design D's brick on a cover block without artwork. */
function Brick() {
  return (
    <svg
      viewBox="0 0 48 32"
      aria-hidden="true"
      className="absolute top-2 right-2 w-[34px] h-[23px] text-white/55"
    >
      <rect x="2" y="12" width="44" height="18" rx="2" fill="currentColor" />
      <rect x="8" y="5" width="9" height="7" rx="1.5" fill="currentColor" />
      <rect x="20" y="5" width="9" height="7" rx="1.5" fill="currentColor" />
      <rect x="32" y="5" width="9" height="7" rx="1.5" fill="currentColor" />
    </svg>
  );
}

const SOLD_STRIPES: CSSProperties = {
  background: 'repeating-linear-gradient(135deg,rgba(0,0,0,.22) 0 3px,transparent 3px 7px)',
};
const newDot =
  'absolute -top-1.5 -right-1.5 w-3 h-3 rounded-full bg-red-600 border-2 border-white z-[2]';

const SPINE_TONE = {
  got: 'bg-green-500 text-white border-black',
  want: 'bg-lego-yellow text-black border-black',
  none: 'bg-white text-gray-400 border-gray-400',
} as const;

interface SpineProps {
  issue: MagazineIssue;
  color: string;
  isNew: boolean;
  selected: boolean;
  onSelect(id: string): void;
}

function Spine({ issue, color, isNew, selected, onSelect }: SpineProps) {
  const state = spineState(issue);
  const sold = issue.status === 'unavailable';
  const label = spineLabel(issue);
  return (
    <button
      type="button"
      data-spine={issue.id}
      data-state={state}
      aria-pressed={selected}
      aria-label={`${issueName(issue)}: ${keptInLine(issue)}${isNew ? ', new' : ''}${sold ? ', sold out' : ''}`}
      onClick={() => onSelect(issue.id)}
      className={`relative flex-none flex flex-col items-center justify-between w-10 h-[140px] sm:w-12 sm:h-[176px] pt-3 pb-1.5 border-2 rounded-t font-black cursor-pointer focus-visible:outline-4 focus-visible:outline-lego-blue ${SPINE_TONE[state]} ${selected ? 'outline-4 outline-lego-blue outline-offset-[3px]' : ''}`}
    >
      <span
        aria-hidden="true"
        className="absolute top-0 left-0 right-0 h-[7px]"
        style={{ background: color }}
      />
      {sold && (
        <span
          aria-hidden="true"
          className="absolute inset-0 pointer-events-none"
          style={SOLD_STRIPES}
        />
      )}
      {isNew && !sold && <span aria-hidden="true" className={newDot} />}
      <span className="relative text-[13px]">{issue.issueNumber ?? ''}</span>
      {/* Whatever does not fit ends in an ellipsis, never a letter cut in half. */}
      <span className="relative min-h-0 [writing-mode:vertical-rl] rotate-180 text-[10px] uppercase tracking-[.06em] whitespace-nowrap overflow-hidden text-ellipsis">
        {label.name}
        {label.year !== null && <span className="hidden sm:inline"> {label.year}</span>}
      </span>
      <span className="relative w-3.5 h-3.5" aria-hidden="true">
        {state === 'want' && <Star size={14} className="fill-black" />}
        {state === 'got' && <Check size={14} strokeWidth={3} />}
      </span>
    </button>
  );
}

const mark =
  'inline-flex items-center gap-1 px-2 py-0.5 border-2 border-black rounded-full text-[10px] font-black uppercase whitespace-nowrap';

interface DetailProps {
  issue: MagazineIssue;
  isNew: boolean;
  showCover: boolean;
  displayCurrency: string;
  exchangeRates: ExchangeRates;
}

function IssueDetail({ issue, isNew, showCover, displayCurrency, exchangeRates }: DetailProps) {
  const cover = useCover(issue.id, showCover);
  const section = sectionOf(issue.sectionKey);
  const name = issueName(issue);
  const number = issueNumberText(issue);
  const price = priceLine(issue, displayCurrency, exchangeRates);
  const seen = firstSeenLine(issue.firstSeenAt);
  const link = brickBudgetLink(issue.id);
  const wanted = issue.wanted && issue.copies === 0;
  return (
    <section
      aria-label={`${name}, details`}
      data-magazine={issue.id}
      className="flex flex-col sm:flex-row gap-2.5 sm:gap-[18px] p-3 sm:p-4 mb-5 bg-white border-4 border-black rounded-lg shadow-[4px_4px_0_#000] sm:shadow-[6px_6px_0_#000]"
    >
      <div
        className={`relative flex items-end flex-none w-[100px] h-[130px] sm:w-[130px] sm:h-[174px] p-2.5 border-2 border-black rounded overflow-hidden font-black uppercase text-[11px] sm:text-[13px] leading-[1.1] ${section.darkText ? 'text-gray-900' : 'text-white [text-shadow:0_1px_2px_rgba(0,0,0,.45)]'}`}
        style={cover ? undefined : { background: section.cover }}
      >
        {cover ? (
          <img
            src={cover}
            alt={`Cover of ${name}`}
            className="absolute inset-0 w-full h-full object-cover bg-gray-100"
          />
        ) : (
          <>
            <Brick />
            <span>
              {issue.series || section.label}
              {number && (
                <>
                  <br />
                  {number}
                </>
              )}
            </span>
          </>
        )}
      </div>
      <div className="flex-1 min-w-0 flex flex-col gap-1.5">
        <h3 className="m-0 text-base sm:text-xl font-black uppercase leading-tight">
          {issue.title}
        </h3>
        <p className="text-[13px] font-bold text-lego-blue">{issueNumberLine(issue)}</p>
        <p className="flex flex-wrap gap-1.5">
          {wanted && (
            <span className={`${mark} bg-lego-yellow`}>
              <Star size={11} className="fill-black" /> Wanted
            </span>
          )}
          {issue.copies > 0 && (
            <span className={`${mark} bg-green-500 text-white`}>
              <Check size={11} strokeWidth={3} /> Bought
              {issue.copies > 1 ? ` x${issue.copies}` : ''}
            </span>
          )}
          {isNew && <span className={`${mark} bg-red-600 text-white`}>New</span>}
          {issue.status === 'unavailable' && (
            <span className={`${mark} bg-gray-200 text-gray-600`}>Sold out</span>
          )}
          {issue.status === 'upcoming' && (
            <span className={`${mark} bg-blue-100 text-blue-900`}>Coming soon</span>
          )}
        </p>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3.5 gap-y-1 mt-1 text-[13px]">
          {price && (
            <>
              <dt className="self-center text-[10px] font-extrabold uppercase text-gray-400">
                Price
              </dt>
              <dd className="m-0 font-bold">{price}</dd>
            </>
          )}
          <dt className="self-center text-[10px] font-extrabold uppercase text-gray-400">
            Availability
          </dt>
          <dd className="m-0 font-bold">{availabilityLabel(issue.status)}</dd>
          {seen && (
            <>
              <dt className="self-center text-[10px] font-extrabold uppercase text-gray-400">
                First seen
              </dt>
              <dd className="m-0 font-bold">{seen}</dd>
            </>
          )}
          <dt className="self-center text-[10px] font-extrabold uppercase text-gray-400">
            Kept in
          </dt>
          <dd className="m-0 font-bold">{keptInLine(issue)}</dd>
        </dl>
        {link && (
          <a
            href={link}
            target="_blank"
            rel="noopener noreferrer"
            title={`Open ${name} in BrickBudget`}
            className="inline-flex items-center gap-1.5 self-start mt-auto px-3.5 py-2 bg-white border-2 border-lego-blue rounded-lg shadow-[4px_4px_0_#006cb7] text-lego-blue text-xs font-black uppercase hover:translate-x-px hover:translate-y-px hover:shadow-[3px_3px_0_#006cb7] transition-all"
          >
            Open in BrickBudget <ExternalLink size={12} />
          </a>
        )}
      </div>
    </section>
  );
}

function ShelfView({
  shelf,
  fresh,
  selectedId,
  onSelect,
}: {
  shelf: Shelf;
  fresh: Set<string>;
  selectedId: string | null;
  onSelect(id: string): void;
}) {
  const parts = shelfCountParts(shelf);
  return (
    <section
      aria-label={shelf.title}
      data-shelf={shelf.section.key || 'other'}
      className="mb-3.5 sm:mb-5 bg-white border-4 border-black rounded-lg overflow-hidden shadow-[3px_3px_0_#000] sm:shadow-[4px_4px_0_#000]"
    >
      <div className="flex items-center gap-2.5 px-3.5 py-2 bg-gray-100 border-b-2 border-black">
        <i
          aria-hidden="true"
          className="w-3.5 h-3.5 border-2 border-black rounded-[3px] flex-none"
          style={{ background: shelf.section.color }}
        />
        <h2 className="m-0 text-sm font-black uppercase">{shelf.title}</h2>
        <span className="flex-1" />
        <span className="text-xs font-extrabold uppercase text-gray-500 text-right">
          <span className="sm:hidden">{parts[0]}</span>
          <span className="hidden sm:inline">{parts.join(', ')}</span>
        </span>
      </div>
      <div
        role="group"
        aria-label={`${shelf.title} issues`}
        className="flex items-end gap-1.5 sm:gap-2 h-[174px] sm:h-[212px] pt-3.5 px-2.5 sm:pt-4 sm:px-3.5 border-b-[12px] border-[#8b5a2b] bg-gradient-to-b from-white to-gray-50 overflow-x-auto overflow-y-hidden"
      >
        {shelf.issues.map((issue) => (
          <Spine
            key={issue.id}
            issue={issue}
            color={shelf.section.color}
            isNew={fresh.has(issue.id)}
            selected={issue.id === selectedId}
            onSelect={onSelect}
          />
        ))}
      </div>
    </section>
  );
}

const linkText =
  'inline-flex items-center gap-1 text-[10px] font-black uppercase text-lego-blue underline whitespace-nowrap';
const plainButton =
  'inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border-2 border-black rounded-lg shadow-[2px_2px_0_#000] text-[11px] font-black uppercase hover:bg-gray-50 disabled:opacity-60 disabled:cursor-wait';

function Legend() {
  const key = 'inline-flex items-center gap-1.5';
  const box = 'relative inline-block flex-none w-[18px] h-[26px] border-2 rounded-[3px]';
  return (
    <div
      aria-label="What the spines show"
      className="flex flex-wrap items-center gap-2.5 sm:gap-4 mb-4 text-[10px] sm:text-[11px] font-extrabold uppercase text-gray-700"
    >
      <span className={key}>
        <i aria-hidden="true" className={`${box} border-black bg-green-500`} />
        Bought
      </span>
      <span className={key}>
        <i aria-hidden="true" className={`${box} border-black bg-lego-yellow`} />
        Wanted
      </span>
      <span className={key}>
        <i aria-hidden="true" className={`${box} border-gray-400 bg-white`} />
        <span className="sm:hidden">Not owned</span>
        <span className="hidden sm:inline">Not wanted or bought</span>
      </span>
      <span className={key}>
        <i aria-hidden="true" className={`${box} border-black bg-white`}>
          <span className={newDot} />
        </i>
        New
      </span>
      <span className={key}>
        <i aria-hidden="true" className={`${box} border-black bg-white overflow-hidden`}>
          <span className="absolute inset-0" style={SOLD_STRIPES} />
        </i>
        Sold out
      </span>
    </div>
  );
}

interface ViewProps {
  magazines: MagazinesState;
  displayCurrency: string;
  exchangeRates: ExchangeRates;
  /** Back to the set grid. */
  onBack(): void;
  /** A phone or a tablet (default: this device): it has no local service, so an empty list is worded for it. */
  phone?: boolean;
}

/** The Magazines view, in place of the set grid while it is open. */
export function MagazinesView({
  magazines,
  displayCurrency,
  exchangeRates,
  onBack,
  phone = onPhoneDevice(),
}: ViewProps) {
  const { source, issues, unseen, readAt, markSeen, cloud, notices } = magazines;
  // The new marks this visit showed stay on their spines while it lasts; the bell forgets them at once.
  const [shownNew, setShownNew] = useState<string[]>(unseen);
  useEffect(() => {
    if (unseen.length === 0) return;
    setShownNew((had) => [...new Set([...had, ...unseen])]);
    markSeen(unseen);
  }, [unseen, markSeen]);

  const shelves = useMemo(() => magazineShelves(issues, shownNew), [issues, shownNew]);
  const fresh = useMemo(() => new Set(shownNew), [shownNew]);
  // Opened with new issues, the first of them is selected; a spine selects its issue, selecting it again closes it.
  const [picked, setPicked] = useState<string | null>(null);
  const firstNew = shelves.flatMap((s) => s.issues).find((i) => fresh.has(i.id))?.id ?? '';
  const selectedId = picked ?? firstNew;
  const selected = issues.find((i) => i.id === selectedId) ?? null;
  const onSelect = (id: string) => setPicked(id === selectedId ? '' : id);

  const back = (
    <button
      type="button"
      onClick={onBack}
      className="inline-flex items-center gap-1.5 mb-3.5 text-xs font-black uppercase text-lego-blue underline"
    >
      <ArrowLeft size={14} /> Back to my sets
    </button>
  );
  const title = (
    <div className="flex flex-wrap items-center gap-3 mb-3.5">
      <h2 className="m-0 text-lg sm:text-2xl font-black uppercase tracking-tight">
        LEGO magazines
      </h2>
      {issues.length > 0 && (
        <span className="text-xs font-extrabold uppercase text-gray-500">
          {issues.length} {issues.length === 1 ? 'issue' : 'issues'}
        </span>
      )}
      <span className="flex-1" />
      {(source === 'service' || source === 'demo') && issues.length > 0 && (
        <span
          className="hidden sm:inline text-xs font-extrabold uppercase text-gray-500"
          data-testid="magazines-read"
        >
          {readLine(readAt)}
          {source === 'demo' && ' (demo: made-up issues)'}
        </span>
      )}
    </div>
  );

  if (source === 'checking') {
    return (
      <section aria-label="Magazines" data-magazines-source={source}>
        {back}
        {title}
        <p className="py-16 text-center font-black uppercase text-gray-400 animate-pulse tracking-widest text-sm">
          Looking for the magazines...
        </p>
      </section>
    );
  }

  if (source === 'none' || issues.length === 0) {
    const all = brickBudgetLink('all');
    const canConnect =
      source === 'none' && (cloud.state === 'signed-out' || cloud.state === 'connecting');
    // Connected (and so something to undo): the wrong Google account is the usual reason for an empty copy.
    const canDisconnect = (source === 'none' || source === 'cloud') && cloud.state === 'connected';
    // LT.PHONE.MAGAZINES-EMPTY: each reason for an empty list in its own words (a phone is told what to do).
    const note = emptyMagazinesNote({ source, cloudState: cloud.state, phone });
    return (
      <section aria-label="Magazines" data-magazines-source={source}>
        {back}
        {title}
        <div
          data-magazines-empty={cloud.state}
          className="px-4 py-6 sm:py-7 text-center border-4 border-dashed border-gray-300 rounded-lg bg-white/60 text-gray-500 font-extrabold"
        >
          <p className="m-0 mb-3">{note.text}</p>
          {note.setting && (
            <p className="m-0 mb-3 text-xs font-bold break-all">
              <code data-magazines-setting="">{note.setting}</code>
            </p>
          )}
          {canDisconnect && cloud.account && (
            <p className="m-0 mb-3 text-xs font-bold">Connected as {cloud.account}.</p>
          )}
          <div className="flex flex-wrap items-center justify-center gap-4">
            {canConnect && (
              <button
                type="button"
                onClick={cloud.connect}
                disabled={cloud.state === 'connecting'}
                className={plainButton}
              >
                {cloud.state === 'connecting' ? 'Connecting...' : 'Connect BrickBudget'}
              </button>
            )}
            {canDisconnect && (
              <button type="button" onClick={cloud.disconnect} className={plainButton}>
                Disconnect
              </button>
            )}
            {all && (
              <a href={all} target="_blank" rel="noopener noreferrer" className={linkText}>
                Open the magazines in BrickBudget <ExternalLink size={11} />
              </a>
            )}
          </div>
          {cloud.error && (
            <p role="alert" className="m-0 mt-3 text-xs font-bold text-lego-red">
              {cloud.error}
            </p>
          )}
        </div>
      </section>
    );
  }

  return (
    <section aria-label="Magazines" data-magazines-source={source}>
      {back}
      {title}
      <div
        role="note"
        className="flex items-center gap-2.5 px-2.5 py-1.5 sm:px-3 sm:py-2 mb-3.5 sm:mb-6 bg-blue-50 border-2 border-lego-blue rounded-lg text-[11px] sm:text-xs font-bold text-blue-900"
      >
        <Info size={16} className="shrink-0" />
        <span className="sm:hidden">Read-only. Change one in BrickBudget.</span>
        <span className="hidden sm:inline">
          Wanted and bought are kept in BrickBudget. A spine only shows them, as BrickBudget last
          synced them. Select a spine to see the issue and the link to open it there.
        </span>
      </div>

      {source === 'cloud' && (
        <p className="flex flex-wrap items-center gap-2 mb-3 text-[11px] font-bold text-gray-500">
          <span>BrickBudget&apos;s synced copy{cloud.account ? `, ${cloud.account}` : ''}.</span>
          <button type="button" onClick={cloud.disconnect} className={linkText}>
            Disconnect
          </button>
        </p>
      )}
      {cloud.error && source === 'cloud' && (
        <p role="alert" className="mb-3 text-xs font-bold text-lego-red">
          {cloud.error}
        </p>
      )}

      {source !== 'demo' && notices === 'default' && (
        <p className="flex flex-wrap items-center gap-2 mb-3 text-[11px] font-bold text-gray-500">
          <button type="button" onClick={magazines.enableNotices} className={plainButton}>
            <BellRing size={13} /> Tell me about new issues
          </button>
          <span>A notification while this app is in the background.</span>
        </p>
      )}
      {source !== 'demo' && notices === 'denied' && (
        <p className="mb-3 text-[11px] font-bold text-gray-500">
          Notifications are blocked for this site, so new issues show on the bell only.
        </p>
      )}

      <Legend />

      {shelves.map((shelf) => (
        <div key={shelf.section.key || 'other'}>
          <ShelfView
            shelf={shelf}
            fresh={fresh}
            selectedId={selected?.id ?? null}
            onSelect={onSelect}
          />
          {selected && shelf.issues.includes(selected) && (
            <IssueDetail
              key={selected.id}
              issue={selected}
              isNew={fresh.has(selected.id)}
              showCover={magazines.covers}
              displayCurrency={displayCurrency}
              exchangeRates={exchangeRates}
            />
          )}
        </div>
      ))}
    </section>
  );
}
