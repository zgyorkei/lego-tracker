import { useEffect, useState } from 'react';
import { Check, ExternalLink, Info, RefreshCcw, Star } from 'lucide-react';
import type { ExchangeRates } from '../lib/currency';
import {
  brickBudgetLink,
  coverUrl,
  issueName,
  MAGAZINE_SECTIONS,
  magazinePrice,
  magazineView,
  readLine,
  sectionLabel,
  type MagazineCard,
  type MagazineFilter,
} from '../lib/magazines';
import type { MagazinesState } from '../hooks/useMagazines';

// LT.MAGAZINES.MAKE: the Magazines view, read-only (the user's answer of 12 Dec 11:3x: BrickBudget owns wanted,
// bought and copies; Brick Tracker shows them with Open in BrickBudget). Laid out as design A's cards
// (docs/design/magazines/a.html) until the user says which parts of A and D make the view.

/** The cover block's colours per series, design A's (no artwork when there is no cover). */
const COVER_TONE: Record<string, string> = {
  batman: 'bg-[linear-gradient(160deg,#1f2937,#facc15)] text-white',
  starwars: 'bg-[linear-gradient(160deg,#e3000b,#1f2937)] text-white',
  spiderman: 'bg-[linear-gradient(160deg,#006cb7,#e3000b)] text-white',
  jurassic: 'bg-[linear-gradient(160deg,#16a34a,#a3e635)] text-black',
  marvel: 'bg-[linear-gradient(160deg,#7f1d1d,#1e3a8a)] text-white',
  dreamzzz: 'bg-[linear-gradient(160deg,#6d28d9,#f9a8d4)] text-white',
};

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

const chip = (on: boolean) =>
  `shrink-0 px-3 py-1 text-[11px] font-black uppercase rounded-lg border-2 border-black whitespace-nowrap transition-colors ${
    on
      ? 'bg-lego-blue text-white shadow-none'
      : 'bg-white shadow-[2px_2px_0px_0px_rgba(0,0,0,1)] hover:bg-gray-50'
  }`;
const mark =
  'inline-flex items-center gap-1 px-2 py-0.5 border-2 border-black rounded-full text-[10px] font-black uppercase whitespace-nowrap';
const openLink =
  'inline-flex items-center gap-1 text-[10px] font-black uppercase text-lego-blue underline whitespace-nowrap';

interface CardProps {
  card: MagazineCard;
  showCover: boolean;
  displayCurrency: string;
  exchangeRates: ExchangeRates;
}

export function MagazineCardView({ card, showCover, displayCurrency, exchangeRates }: CardProps) {
  const { issue, isNew } = card;
  const cover = useCover(issue.id, showCover);
  const copies = issue.copies;
  const wanted = issue.wanted && copies === 0;
  const price = magazinePrice(issue, displayCurrency, exchangeRates);
  const euro =
    displayCurrency !== 'EUR' && issue.priceEur !== null
      ? magazinePrice(issue, 'EUR', exchangeRates)
      : null;
  const number =
    issue.issueNumber !== null && issue.issueYear !== null
      ? `${issue.issueNumber}/${issue.issueYear}`
      : null;
  const name = issueName(issue);
  const link = brickBudgetLink(issue.id);
  const border =
    copies > 0 ? 'border-green-500' : wanted ? 'border-lego-yellow' : 'border-gray-300';

  return (
    <article
      aria-label={name}
      data-magazine={issue.id}
      className={`bg-white border-4 ${border} rounded-lg overflow-hidden shadow-xl flex flex-col`}
    >
      <div
        className={`relative h-40 flex items-end p-2.5 ${cover ? 'bg-gray-100' : (COVER_TONE[issue.sectionKey] ?? 'bg-gray-700 text-white')}`}
      >
        {cover ? (
          <img
            src={cover}
            alt={`Cover of ${name}`}
            className="absolute inset-0 w-full h-full object-contain"
          />
        ) : (
          <span className="font-black uppercase text-[13px] leading-tight [text-shadow:0_1px_2px_rgba(0,0,0,.35)]">
            {issue.series || sectionLabel(issue.sectionKey)}
            {number && (
              <>
                <br />
                {number}
              </>
            )}
          </span>
        )}
      </div>
      <div className="p-3 flex flex-col gap-1 flex-1">
        <h3 className="m-0 text-sm font-black uppercase tracking-tight">
          {issue.series || issue.title}
        </h3>
        <p className="text-xs font-bold text-lego-blue">
          {number ? `${number} - ` : ''}
          {sectionLabel(issue.sectionKey)}
        </p>
        {price && (
          <p className="leading-tight">
            <span className="block text-[10px] uppercase font-black text-gray-400">Price</span>
            <b className="text-base font-black text-lego-blue">{price}</b>
            {euro && <span className="ml-1.5 text-[11px] font-bold text-gray-500">{euro}</span>}
          </p>
        )}
        <div className="mt-auto pt-2 flex flex-wrap items-center justify-between gap-2">
          <span className="flex flex-wrap gap-1.5">
            {wanted && (
              <span className={`${mark} bg-lego-yellow`}>
                <Star size={11} className="fill-black" /> Wanted
              </span>
            )}
            {copies > 0 && (
              <span className={`${mark} bg-green-500 text-white`}>
                <Check size={11} /> Bought{copies > 1 ? ` x${copies}` : ''}
              </span>
            )}
            {isNew && <span className={`${mark} bg-red-600 text-white`}>New</span>}
            {issue.status === 'upcoming' && (
              <span className={`${mark} bg-blue-100 text-blue-900`}>Coming soon</span>
            )}
            {issue.status === 'unavailable' && (
              <span className={`${mark} bg-gray-200 text-gray-600`}>Sold out</span>
            )}
          </span>
          {link && (
            <a
              href={link}
              target="_blank"
              rel="noopener noreferrer"
              className={openLink}
              title={`Open ${name} in BrickBudget`}
            >
              Open in BrickBudget <ExternalLink size={11} />
            </a>
          )}
        </div>
      </div>
    </article>
  );
}

interface ViewProps {
  magazines: MagazinesState;
  displayCurrency: string;
  exchangeRates: ExchangeRates;
  /** Opened from the bell: start on the new issues. */
  startFilter?: MagazineFilter;
}

/** The Magazines view, in place of the set grid while its segment is chosen. */
export function MagazinesView({
  magazines,
  displayCurrency,
  exchangeRates,
  startFilter = 'all',
}: ViewProps) {
  const { source, issues, unseen, readAt, markSeen } = magazines;
  const [filter, setFilter] = useState<MagazineFilter>(startFilter);
  // The new marks this visit showed stay on their cards while it lasts; the service forgets them at once.
  const [shownNew, setShownNew] = useState<string[]>(unseen);
  useEffect(() => {
    if (unseen.length === 0) return;
    setShownNew((had) => [...new Set([...had, ...unseen])]);
    markSeen(unseen);
  }, [unseen, markSeen]);

  if (source === 'checking') {
    return (
      <p className="py-16 text-center font-black uppercase text-gray-400 animate-pulse tracking-widest text-sm">
        Looking for the magazines...
      </p>
    );
  }
  if (source === 'none' || issues.length === 0) {
    const all = brickBudgetLink('all');
    return (
      <div className="flex flex-col items-center justify-center py-16 px-4 gap-3 bg-gray-50 border-4 border-dashed border-gray-200 rounded-2xl text-center">
        <p className="text-gray-500 font-black uppercase tracking-wide text-sm max-w-md">
          {source === 'service'
            ? 'BrickBudget on this PC has not read the magazines yet.'
            : 'The magazines are read on your PC, and this device has no copy of them.'}
        </p>
        {source === 'service' ? (
          <p className="text-gray-400 font-bold text-xs max-w-md">
            Its first read lists them here.
          </p>
        ) : (
          all && (
            <a href={all} target="_blank" rel="noopener noreferrer" className={openLink}>
              Open the magazines in BrickBudget <ExternalLink size={11} />
            </a>
          )
        )}
      </div>
    );
  }

  const view = magazineView(issues, shownNew, filter);
  const chips: { key: MagazineFilter; label: string }[] = [
    { key: 'all', label: `All ${view.total}` },
    ...MAGAZINE_SECTIONS.filter((s) => view.counts[s.key] > 0).map((s) => ({
      key: s.key,
      label: s.label,
    })),
    ...(view.counts.new ? [{ key: 'new', label: `New ${view.counts.new}` }] : []),
    { key: 'wanted', label: `Wanted ${view.counts.wanted}` },
    { key: 'bought', label: `Bought ${view.counts.bought}` },
  ];

  return (
    <section aria-label="Magazines" data-magazines-source={source}>
      <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
        <p className="text-xs font-extrabold uppercase text-gray-500" data-testid="magazines-read">
          {view.total} issues, {readLine(readAt)}
          {source === 'demo' && ' (demo: made-up issues)'}
        </p>
        {source === 'service' && (
          <button
            type="button"
            onClick={magazines.reload}
            className="inline-flex items-center gap-1 text-[10px] font-black uppercase text-lego-blue"
            title="Ask the service on this PC again"
          >
            <RefreshCcw size={12} /> Check again
          </button>
        )}
      </div>

      <div
        role="note"
        className="flex items-center gap-2.5 px-3 py-2 mb-6 bg-blue-50 border-2 border-lego-blue rounded-lg text-xs font-bold text-blue-900"
      >
        <Info size={16} className="shrink-0" />
        <span>
          Wanted and bought are kept in BrickBudget. This view only shows them, as BrickBudget last
          synced them to the service on this PC. To change one, use Open in BrickBudget.
        </span>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:gap-6 mb-6 sm:mb-8">
        <div className="bg-white border-4 border-lego-yellow p-3 sm:p-4 rounded-lg shadow-xl">
          <p className="text-xs font-black uppercase opacity-50 mb-1">Wanted</p>
          <p className="text-xl font-black">
            {view.wanted}
            <span className="ml-2 text-xs font-bold text-gray-500">
              on BrickBudget&apos;s wishlist
            </span>
          </p>
        </div>
        <div className="bg-white border-4 border-green-500 p-3 sm:p-4 rounded-lg shadow-xl">
          <p className="text-xs font-black uppercase opacity-50 mb-1">Bought</p>
          <p className="text-xl font-black">
            {view.boughtIssues} {view.boughtIssues === 1 ? 'issue' : 'issues'}
            <span className="ml-2 text-xs font-bold text-gray-500">
              {view.boughtCopies} {view.boughtCopies === 1 ? 'copy' : 'copies'}, booked in
              BrickBudget
            </span>
          </p>
        </div>
      </div>

      <div
        className="flex gap-2 mb-5 overflow-x-auto sm:overflow-visible sm:flex-wrap -mx-1 px-1 pb-1.5"
        role="group"
        aria-label="Show magazines"
      >
        {chips.map((c) => (
          <button
            key={c.key}
            type="button"
            onClick={() => setFilter(c.key)}
            aria-pressed={filter === c.key}
            className={chip(filter === c.key)}
          >
            {c.label}
          </button>
        ))}
      </div>

      {view.cards.length === 0 ? (
        <p className="py-12 text-center bg-gray-50 border-4 border-dashed border-gray-200 rounded-2xl text-gray-400 font-black uppercase tracking-widest text-sm">
          No magazines here
        </p>
      ) : (
        <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 sm:gap-6">
          {view.cards.map((card) => (
            <MagazineCardView
              key={card.issue.id}
              card={card}
              showCover={source === 'service'}
              displayCurrency={displayCurrency}
              exchangeRates={exchangeRates}
            />
          ))}
        </div>
      )}
    </section>
  );
}
