// LT.THEME-AUTO: a page for scripts/theme-auto-check.cjs only (not part of the app, not built, not
// type-checked: scripts/ is outside tsconfig). It mounts the REAL SetCard and the REAL
// useThemeBackfill hook over a fake "account": the sets live in localStorage, so a reload gives back
// what was kept, and every update the cards and the backfill send is recorded in
// window.__fake.updates. The lookups themselves go to the dev server, where the check answers them
// itself. No Firebase, nobody's data.
import { useCallback, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../src/index.css';
import { SetCard } from '../src/components/SetCard';
import { useThemeBackfill } from '../src/hooks/useThemeBackfill';

const KEY = 'themeAutoHarness.sets.v1';

const base = {
  userId: 'check-uid',
  status: 'planned',
  priority: 'medium',
  legoPriceHuf: 49990,
  productImage: null,
  legoUrl: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  hasFetchedLegoInfo: true,
  marketPrices: { exchangeRate: 400 },
};

// Three sets added earlier: two without a theme (one that a source knows, one that none does) and
// one the user filed under a theme of their own.
const seed = () => [
  { ...base, id: 'set-a', setNumber: '21348', name: 'Dungeons and Dragons' },
  { ...base, id: 'set-b', setNumber: '10316', name: 'Rivendell', theme: 'My shelf' },
  { ...base, id: 'set-c', setNumber: '99999', name: 'Unlisted' },
];

const load = () => {
  const text = localStorage.getItem(KEY);
  if (text) return JSON.parse(text);
  const first = seed();
  localStorage.setItem(KEY, JSON.stringify(first));
  return first;
};

const fake = { updates: [] as { id: string; updates: Record<string, unknown> }[] };
(window as unknown as { __fake: typeof fake }).__fake = fake;

const getPriceHistory = async () => [];
const onAddPriceHistory = async () => {};
const onDelete = () => {};

function Page() {
  const [sets, setSets] = useState(load);
  const onUpdate = useCallback(async (id: string, updates: Record<string, unknown>) => {
    fake.updates.push({ id, updates });
    setSets((prev: Record<string, unknown>[]) => {
      const next = prev.map((s) => (s.id === id ? { ...s, ...updates } : s));
      localStorage.setItem(KEY, JSON.stringify(next));
      return next;
    });
  }, []);
  // The add form's own write, as App sends it: a number, a status, details not read yet.
  const addSet = () =>
    setSets((prev: Record<string, unknown>[]) => {
      const next = [
        ...prev,
        {
          ...base,
          id: 'set-new',
          setNumber: '75192',
          name: 'Lego Set 75192',
          legoPriceHuf: 0,
          hasFetchedLegoInfo: false,
        },
      ];
      localStorage.setItem(KEY, JSON.stringify(next));
      return next;
    });
  useThemeBackfill(sets, onUpdate as never, true);
  return (
    <main className="p-3 flex flex-col gap-4 max-w-5xl mx-auto">
      <button type="button" onClick={addSet} className="self-start border rounded px-3 py-1">
        Add set 75192
      </button>
      {sets.map((set: never) => (
        <SetCard
          key={(set as { id: string }).id}
          set={set}
          onUpdate={onUpdate as never}
          onDelete={onDelete}
          getPriceHistory={getPriceHistory}
          onAddPriceHistory={onAddPriceHistory}
          priceSources={[]}
          displayCurrency="HUF"
          exchangeRates={null}
          themes={['My shelf']}
          dealThreshold={20}
        />
      ))}
    </main>
  );
}

createRoot(document.getElementById('root') as HTMLElement).render(<Page />);
