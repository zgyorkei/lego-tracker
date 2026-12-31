import { Plus, X } from 'lucide-react';
import { SourceIdInput } from './SourceIdInput';
import { TeachSourcePanel } from './TeachSourcePanel';
import { useServiceGemini } from '../hooks/useLocalBrowser';
import type { LocalBrowser } from '../lib/platform';
import { withUrlTemplate } from '../lib/priceSources';
import {
  DEFAULT_PRICE_SOURCES,
  PERMANENT_SOURCE_IDS,
  SUPPORTED_CURRENCIES,
  builtInLookupOf,
  isDesktopOnlySource,
  isSupportedCurrency,
  type PriceSource,
} from '../types';

/** The most price sources a list holds: MAX_SOURCES on the server and the userSettings rule. */
export const MAX_PRICE_SOURCES = 15;

interface Props {
  priceSources: PriceSource[];
  savePriceSources: (sources: PriceSource[]) => void;
  /** Why the list could not be loaded or saved (usePriceSources' error). */
  error: string | null;
  /** Demo Mode: the list is shown and locked. */
  isDemoMode: boolean;
  /** Who reads the shops with a real browser: the local service, or nobody (Gemini). */
  localReader: LocalBrowser;
  /** Set numbers a new source is taught with. */
  teachSamples: string[];
}

/** A fresh source: a placeholder shop the user fills in. */
function newSource(): PriceSource {
  const randomColor =
    '#' +
    Math.floor(Math.random() * 16777215)
      .toString(16)
      .padStart(6, '0');
  return {
    id: `source-${Date.now()}`,
    name: 'New Source',
    urlTemplate: 'https://example.com/search?q={setNumber}',
    currency: 'EUR',
    color: randomColor,
  };
}

/**
 * The price sources' cards (LT.PHONE.SETTINGS.MAKE): what the Price Sources modal held, moved as it is into the
 * Settings page. Every edit goes through `savePriceSources` (usePriceSources, userSettings/{uid}), which debounces the
 * write. The Teach panel asks the local service whether it has a Gemini key when this mounts, that is, when Settings
 * opens (it used to be when the modal opened).
 */
export function PriceSourcesEditor({
  priceSources,
  savePriceSources,
  error,
  isDemoMode,
  localReader,
  teachSamples,
}: Props) {
  const serviceGemini = useServiceGemini(localReader === 'service');

  return (
    <div data-price-sources="">
      <p className="text-sm font-bold text-gray-600 mb-4">
        Configure websites to search for market prices. Use <code>{'{setNumber}'}</code> in the URL
        template where the Lego set number should go.{' '}
        {localReader === 'service'
          ? 'The local service on this PC reads these pages with its own browser. Teach a new shop once, and it is remembered on every device.'
          : 'Gemini will scrape these URLs.'}
      </p>
      {error && (
        <div
          role="alert"
          className="mb-4 bg-red-50 border-2 border-red-200 text-red-600 font-bold text-sm rounded-lg px-4 py-3"
        >
          {error}
        </div>
      )}

      <div className="space-y-4 mb-4">
        {priceSources.map((source, index) => {
          const isPermanent = PERMANENT_SOURCE_IDS.includes(source.id);
          // kocka.hu and the like are read by the server's own lookups:
          // their fields are fixed and they are not taught, but they can
          // be removed.
          const isBuiltInLookup = builtInLookupOf(source) !== null;
          const lockEdit = isDemoMode || isPermanent || isBuiltInLookup;
          return (
            // Keyed by id, not index: deleting a source mid-list used to
            // re-key the survivors, so React reused the wrong DOM nodes
            // and input state jumped to the neighbouring row.
            <div
              key={source.id}
              data-source-card={source.id}
              className="bg-gray-50 border-2 border-black p-4 rounded-lg relative group"
            >
              {isPermanent && (
                <span className="absolute top-2 right-2 text-[9px] font-black uppercase tracking-wider text-gray-400 pointer-events-none">
                  Permanent
                </span>
              )}
              {!isDemoMode && !isPermanent && (
                <button
                  type="button"
                  onClick={() => {
                    const newSources = [...priceSources];
                    newSources.splice(index, 1);
                    savePriceSources(newSources);
                  }}
                  aria-label={`Remove ${source.name || 'this source'}`}
                  title={`Remove ${source.name || 'this source'}`}
                  className="absolute top-2 right-2 text-gray-400 hover:text-red-500 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 max-md:opacity-100 transition-opacity"
                >
                  <X size={16} />
                </button>
              )}
              <div className="grid grid-cols-2 gap-2 mb-2">
                <div>
                  <label
                    htmlFor={`src-${source.id}-id`}
                    className="block text-[10px] font-black uppercase text-gray-500 mb-1"
                  >
                    ID (Short name)
                  </label>
                  <SourceIdInput
                    inputId={`src-${source.id}-id`}
                    id={source.id}
                    disabled={lockEdit}
                    taken={priceSources.filter((_, i) => i !== index).map((s) => s.id)}
                    onCommit={(value) =>
                      savePriceSources(
                        priceSources.map((s, i) => (i === index ? { ...s, id: value } : s))
                      )
                    }
                  />
                </div>
                <div>
                  <label
                    htmlFor={`src-${source.id}-name`}
                    className="block text-[10px] font-black uppercase text-gray-500 mb-1"
                  >
                    Display Name
                  </label>
                  <input
                    id={`src-${source.id}-name`}
                    type="text"
                    disabled={lockEdit}
                    value={source.name}
                    onChange={(e) => {
                      const value = e.target.value;
                      savePriceSources(
                        priceSources.map((s, i) => (i === index ? { ...s, name: value } : s))
                      );
                    }}
                    className="w-full bg-white border border-black p-2 rounded text-sm font-bold disabled:bg-gray-100 disabled:text-gray-500"
                  />
                </div>
              </div>
              <div className="mb-2">
                <label
                  htmlFor={`src-${source.id}-url`}
                  className="block text-[10px] font-black uppercase text-gray-500 mb-1"
                >
                  URL Template
                </label>
                <input
                  id={`src-${source.id}-url`}
                  type="text"
                  disabled={lockEdit}
                  value={source.urlTemplate}
                  onChange={(e) => {
                    const urlTemplate = e.target.value;
                    savePriceSources(
                      priceSources.map((s, i) =>
                        i === index ? withUrlTemplate(s, urlTemplate) : s
                      )
                    );
                  }}
                  className="w-full bg-white border border-black p-2 rounded text-sm font-mono disabled:bg-gray-100 disabled:text-gray-500"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label
                    htmlFor={`src-${source.id}-currency`}
                    className="block text-[10px] font-black uppercase text-gray-500 mb-1"
                  >
                    Currency
                  </label>
                  <select
                    id={`src-${source.id}-currency`}
                    value={source.currency}
                    disabled={lockEdit}
                    onChange={(e) => {
                      if (!isSupportedCurrency(e.target.value)) return;
                      const currency = e.target.value;
                      // Replace the entry rather than mutating it: the
                      // array spread is shallow, so assigning through
                      // it edited the object still held in state.
                      savePriceSources(
                        priceSources.map((s, i) => (i === index ? { ...s, currency } : s))
                      );
                    }}
                    className="w-full bg-white border border-black p-2 rounded text-sm font-bold disabled:bg-gray-100 disabled:text-gray-500"
                  >
                    {SUPPORTED_CURRENCIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label
                    htmlFor={`src-${source.id}-color`}
                    className="block text-[10px] font-black uppercase text-gray-500 mb-1"
                  >
                    Chart Color
                  </label>
                  <div className="flex gap-2">
                    <input
                      id={`src-${source.id}-color`}
                      type="color"
                      disabled={isDemoMode || isPermanent}
                      value={source.color}
                      onChange={(e) => {
                        const color = e.target.value;
                        savePriceSources(
                          priceSources.map((s, i) => (i === index ? { ...s, color } : s))
                        );
                      }}
                      className="h-9 w-12 flex-none cursor-pointer border border-black rounded disabled:opacity-50"
                    />
                    <input
                      type="text"
                      value={source.color}
                      readOnly
                      aria-label={`Colour of ${source.name || 'this source'}`}
                      className="w-full min-w-0 bg-gray-100 border border-black p-2 rounded text-sm font-mono text-gray-500"
                    />
                  </div>
                </div>
              </div>
              {isBuiltInLookup && !isPermanent && (
                <p className="mt-2 text-[10px] font-bold text-gray-500">
                  Built-in lookup: prices come from the shop&apos;s own search, so this source needs
                  no teaching.
                  {isDesktopOnlySource(source) &&
                    ` Only a local browser can read this shop (the local service behind the Chrome app, or the desktop app); the website shows the price it last found${builtInLookupOf(source) === 'tesco' ? ', with any Clubcard price beside the regular one' : ''}.`}
                </p>
              )}
              {localReader && !isPermanent && !isBuiltInLookup && (
                <TeachSourcePanel
                  source={source}
                  sampleSetNumbers={teachSamples}
                  geminiMissing={localReader === 'service' && serviceGemini === false}
                  onSave={(recipe) =>
                    savePriceSources(
                      priceSources.map((s) => (s.id === source.id ? { ...s, scraper: recipe } : s))
                    )
                  }
                />
              )}
            </div>
          );
        })}
      </div>

      {/* The cap matches MAX_SOURCES on the server and the userSettings rule. */}
      {!isDemoMode && priceSources.length < MAX_PRICE_SOURCES && (
        <button
          type="button"
          onClick={() => savePriceSources([...priceSources, newSource()])}
          className="w-full py-3 mb-4 font-black uppercase text-sm border-2 border-dashed border-gray-400 text-gray-500 rounded-lg hover:bg-gray-50 hover:text-gray-900 transition-colors flex items-center justify-center gap-2"
        >
          <Plus size={16} /> Add Price Source
        </button>
      )}

      <div className="pt-2 border-t-2 border-gray-100">
        <button
          type="button"
          onClick={() => !isDemoMode && savePriceSources(DEFAULT_PRICE_SOURCES)}
          disabled={isDemoMode}
          className="py-3 font-black uppercase text-[10px] text-gray-500 hover:text-gray-900 transition-colors underline text-left disabled:opacity-50 disabled:no-underline"
        >
          Reset Defaults
        </button>
      </div>
    </div>
  );
}
