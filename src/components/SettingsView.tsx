import type { ReactNode } from 'react';
import { ArrowLeft, LogOut as LogOutIcon, Settings as SettingsIcon } from 'lucide-react';
import { DealStepper } from './DealThreshold';
import { PriceSourcesEditor, MAX_PRICE_SOURCES } from './PriceSourcesEditor';
import { BUILD_LABEL } from '../lib/build';
import type { DataSource, SourcePreference } from '../lib/dataSource';
import type { LocalBrowser } from '../lib/platform';
import type { Look } from '../lib/looks';
import { newestPriceRefresh, shortWhen } from '../lib/storageSummary';
import { SUPPORTED_CURRENCIES, type LegoSet, type PriceSource } from '../types';

// LT.PHONE.SETTINGS.MAKE (the user's pick A from docs/proposals/lt-settings/): Settings is a view of its own,
// like Magazines and Deals, opened from the gear in the header (or the tray's Settings...). One scrolling page with a
// card for each thing that used to sit in the header, in a dialog or in the round button at the bottom right: the data
// source (with the facts of the old storage dialog), the display currency, the deal percentage (the Deals view keeps
// its own stepper on the same number), the Looks (the colour palette), the price sources (the old Price Sources
// modal's cards) and the account (Sign out, or Exit Demo).

/** The sections the jump chips go to, in the order the page shows them on a phone. */
export const SETTINGS_SECTIONS = [
  { id: 'settings-data', label: 'Data source' },
  { id: 'settings-currency', label: 'Currency' },
  { id: 'settings-deals', label: 'Deal percentage' },
  { id: 'settings-looks', label: 'Looks' },
  { id: 'settings-sources', label: 'Price sources' },
  { id: 'settings-account', label: 'Account' },
] as const;

interface Props {
  onBack: () => void;
  isDemoMode: boolean;

  // Data source
  signedIn: boolean;
  source: DataSource;
  /** The Firebase project the website reads, when it has one. */
  projectId: string | null;
  /** What went wrong with Firestore (stepsFor's title), when it failed. */
  problem: string | null;
  /** Auto moved to the desktop's copy because Firestore failed. */
  switched: boolean;
  online: boolean;
  sets: readonly Pick<LegoSet, 'lastPricesRefreshTime'>[];
  /** The Data choice (Auto, Firebase, Desktop copy), where this website has both. */
  canChoose: boolean;
  preference: SourcePreference;
  onPreference: (next: SourcePreference) => void;

  // Display currency
  displayCurrency: string;
  onDisplayCurrency: (currency: string) => void;

  // Deal percentage (the one useDealThreshold, shared with the Deals view)
  dealThreshold: number;
  onDealThreshold: (value: number) => void;
  dealThresholdError: string | null;

  // Looks (the app's colours, kept on the device)
  looks: readonly Look[];
  look: string;
  onLook: (id: string) => void;

  // Price sources
  priceSources: PriceSource[];
  savePriceSources: (sources: PriceSource[]) => void;
  priceSourcesError: string | null;
  localReader: LocalBrowser;
  teachSamples: string[];

  // Account
  displayName: string | null;
  onSignOut: () => void;
  onExitDemo: () => void;
}

function jumpTo(id: string) {
  const reduced =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  document
    .getElementById(id)
    ?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
}

function Card({
  id,
  title,
  tag,
  className = '',
  children,
}: {
  id: string;
  title: string;
  tag?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      className={`scroll-mt-24 min-w-0 bg-white border-4 border-black rounded-[14px] p-4 shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] ${className}`}
    >
      <h3
        id={`${id}-title`}
        className="mb-2 flex flex-wrap items-center gap-2 text-[15px] font-black uppercase"
      >
        {title}
        {tag && (
          <span className="rounded border-2 border-black bg-gray-100 px-1.5 text-[10px] leading-4">
            {tag}
          </span>
        )}
      </h3>
      {children}
    </section>
  );
}

const SELECT_CLASS =
  'w-full max-w-xs px-3 py-2 bg-gray-100 border-2 border-black rounded-md font-black text-xs uppercase cursor-pointer outline-none hover:bg-gray-200 transition-colors';

/** Where the sets are read from and how it stands: what the storage dialog said, with the data choice above it. */
export function DataSourceCard(
  p: Pick<
    Props,
    | 'isDemoMode'
    | 'signedIn'
    | 'source'
    | 'projectId'
    | 'problem'
    | 'switched'
    | 'online'
    | 'sets'
    | 'canChoose'
    | 'preference'
    | 'onPreference'
  >
) {
  const newest = newestPriceRefresh(p.sets);
  return (
    <Card id="settings-data" title="Data source">
      {p.isDemoMode ? (
        <p className="mb-3 text-sm text-gray-600">
          Demo Mode shows made-up sample sets in this window. Nothing is read from your account or
          saved.
        </p>
      ) : (
        <p className="mb-3 text-sm text-gray-600">
          {p.source === 'drive'
            ? 'This device shows the copy your desktop app keeps on its PC, through your Google Drive. Changes made here reach the desktop in batches and show here once it has taken them.'
            : 'This device reads and writes your sets, price history and settings in Firebase, live on every device you sign in on.'}
          {p.switched &&
            " Firebase failed, so Auto moved to the desktop's copy until you switch back."}
        </p>
      )}

      {p.problem && !p.isDemoMode && (
        <p
          role="alert"
          className="mb-3 border-2 border-lego-red bg-red-50 rounded-lg p-3 font-bold text-sm"
        >
          {p.problem}
        </p>
      )}

      {p.canChoose && !p.isDemoMode && (
        <div className="mb-3">
          <label htmlFor="data-source" className="block font-bold text-sm mb-1">
            Where your sets come from on this device
          </label>
          <select
            id="data-source"
            value={p.preference}
            onChange={(e) => p.onPreference(e.target.value as SourcePreference)}
            className={SELECT_CLASS}
          >
            <option value="auto">Auto</option>
            <option value="firebase">Firebase</option>
            <option value="desktop">Desktop copy</option>
          </select>
          <p className="mt-1 text-xs font-bold text-gray-500">
            Kept on this device only. Auto reads Firebase and falls back to the desktop copy through
            Google Drive if Firebase fails.
          </p>
        </div>
      )}

      <dl
        data-storage-facts=""
        className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm"
      >
        <dt className="font-bold">Sets</dt>
        <dd>{p.signedIn || p.isDemoMode ? p.sets.length : 'not signed in'}</dd>
        {!p.isDemoMode && (
          <>
            <dt className="font-bold">Prices refreshed</dt>
            <dd>{newest === null ? 'not yet' : shortWhen(newest)}</dd>
            <dt className="font-bold">Connection</dt>
            <dd>{p.online ? 'online' : 'offline'}</dd>
            {p.source === 'firestore' && p.projectId && (
              <>
                <dt className="font-bold">Firebase project</dt>
                <dd className="break-all font-mono text-xs">{p.projectId}</dd>
              </>
            )}
          </>
        )}
        <dt className="font-bold">Version</dt>
        <dd className="font-mono text-xs">{BUILD_LABEL}</dd>
      </dl>
    </Card>
  );
}

/** The page: header bar, jump chips and the cards (one column on a phone, two from 768 px). */
export function SettingsView(p: Props) {
  return (
    <section aria-label="Settings" data-settings-view="">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 mb-3 bg-white border-2 border-black rounded-lg px-3 py-2 shadow-[4px_4px_0px_0px_rgba(0,0,0,1)]">
        <button
          type="button"
          onClick={p.onBack}
          className="flex-none flex items-center gap-1.5 px-3 py-1.5 bg-gray-100 hover:bg-gray-200 border-2 border-black rounded font-black text-[10px] uppercase"
        >
          <ArrowLeft size={14} aria-hidden="true" /> Sets
        </button>
        <h2 className="flex items-center gap-1.5 font-black uppercase text-lg">
          <SettingsIcon size={18} aria-hidden="true" /> Settings
        </h2>
      </div>

      <nav
        aria-label="Jump to a setting"
        className="mb-4 -mx-1 flex gap-2 overflow-x-auto px-1 pb-1"
      >
        {SETTINGS_SECTIONS.map((s) => (
          <button
            key={s.id}
            type="button"
            onClick={() => jumpTo(s.id)}
            className="flex-none rounded-full border-2 border-black bg-white px-2.5 py-1 text-[11px] font-black uppercase hover:bg-gray-100"
          >
            {s.label}
          </button>
        ))}
      </nav>

      {/* A phone reads the cards top to bottom in the order above. From 768 px the small cards stand in the
          left column and the price sources, which are long, take the right one (the explicit rows keep the left
          cards at their own height instead of stretching them to share the price sources'). */}
      <div className="grid gap-4 md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] md:grid-rows-[auto_auto_auto_auto_1fr] md:items-start">
        <div className="contents md:[&>*]:col-start-1">
          <DataSourceCard
            isDemoMode={p.isDemoMode}
            signedIn={p.signedIn}
            source={p.source}
            projectId={p.projectId}
            problem={p.problem}
            switched={p.switched}
            online={p.online}
            sets={p.sets}
            canChoose={p.canChoose}
            preference={p.preference}
            onPreference={p.onPreference}
          />

          <Card id="settings-currency" title="Display currency">
            <p className="mb-3 text-sm text-gray-600">
              Every price is shown in this currency. A shop&apos;s own price stays as the shop gives
              it.
            </p>
            <label htmlFor="display-currency" className="sr-only">
              Display currency
            </label>
            <select
              id="display-currency"
              value={p.displayCurrency}
              onChange={(e) => p.onDisplayCurrency(e.target.value)}
              className={SELECT_CLASS}
            >
              {SUPPORTED_CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </Card>

          <Card id="settings-deals" title="Deal percentage">
            <p className="mb-3 text-sm text-gray-600">
              A planned set is a deal when its lowest tracked price is at least{' '}
              <b>{p.dealThreshold}%</b> below lego.com. A set&apos;s own percentage (the pencil on
              its card) still wins for that set.
            </p>
            <div className="flex flex-wrap items-center gap-3 text-xs font-bold text-gray-600">
              <DealStepper
                value={p.dealThreshold}
                onChange={p.onDealThreshold}
                label="global deal percentage"
              />
              <span>The Deals view keeps its own stepper. Both change this one number.</span>
            </div>
            {p.dealThresholdError && (
              <p role="alert" className="mt-3 text-xs font-bold text-red-600">
                {p.dealThresholdError}
              </p>
            )}
          </Card>

          <Card id="settings-looks" title="Looks">
            <p className="mb-3 text-sm text-gray-600">
              The colours of the page (not a LEGO theme). Kept on this device only.
            </p>
            <div role="group" aria-label="Looks" className="flex flex-wrap gap-2">
              {p.looks.map((l) => (
                <button
                  key={l.id}
                  type="button"
                  data-look={l.id}
                  aria-pressed={p.look === l.id}
                  onClick={() => p.onLook(l.id)}
                  className={`rounded-lg border-2 border-black px-3 py-1.5 text-xs font-black uppercase ${p.look === l.id ? 'bg-lego-yellow text-black' : 'bg-white text-gray-600 hover:bg-gray-100'}`}
                >
                  {l.name}
                </button>
              ))}
            </div>
          </Card>

          <Card
            id="settings-account"
            title="Account"
            className="max-md:order-6 md:row-start-5 md:self-start"
          >
            {p.isDemoMode ? (
              <div className="flex items-center gap-3">
                <div className="min-w-0 flex-1">
                  <div className="font-black uppercase text-sm">Demo Mode</div>
                  <div className="text-xs font-bold text-gray-500">
                    Sample sets with made-up prices
                  </div>
                </div>
                <button
                  type="button"
                  onClick={p.onExitDemo}
                  className="flex-none flex items-center gap-2 rounded-lg border-2 border-black bg-white px-3 py-2 text-xs font-black uppercase text-red-600 shadow-[3px_3px_0px_0px_rgba(0,0,0,1)]"
                >
                  <LogOutIcon size={16} aria-hidden="true" /> Exit Demo
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-3">
                <span
                  aria-hidden="true"
                  className="flex size-10 flex-none items-center justify-center rounded-full border-2 border-black bg-lego-yellow text-lg font-black"
                >
                  {(p.displayName ?? '?').trim().charAt(0).toUpperCase() || '?'}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-black uppercase text-sm">
                    {p.displayName ?? 'Signed in'}
                  </div>
                  <div className="text-xs font-bold text-gray-500">Signed in with Google</div>
                </div>
                <button
                  type="button"
                  onClick={p.onSignOut}
                  className="flex-none flex items-center gap-2 rounded-lg border-2 border-black bg-white px-3 py-2 text-xs font-black uppercase text-red-600 shadow-[3px_3px_0px_0px_rgba(0,0,0,1)]"
                >
                  <LogOutIcon size={16} aria-hidden="true" /> Sign out
                </button>
              </div>
            )}
          </Card>
        </div>

        <Card
          id="settings-sources"
          title="Price sources"
          tag={`${p.priceSources.length} of ${MAX_PRICE_SOURCES}`}
          className="max-md:order-5 md:col-start-2 md:row-start-1 md:row-span-5"
        >
          <PriceSourcesEditor
            priceSources={p.priceSources}
            savePriceSources={p.savePriceSources}
            error={p.priceSourcesError}
            isDemoMode={p.isDemoMode}
            localReader={p.localReader}
            teachSamples={p.teachSamples}
          />
        </Card>
      </div>
    </section>
  );
}
