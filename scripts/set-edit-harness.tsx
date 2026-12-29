// LT.SET-EDIT: a page for scripts/set-edit-check.cjs only (not part of the app, not built, not
// type-checked: scripts/ is outside tsconfig). It mounts the REAL SetCard (and so the real Edit
// dialog) for two added sets over a fake "account": the sets live in localStorage, so a page
// reload gives back what a save kept, and every update the cards send is recorded in
// window.__fake.updates for the check to read. No Firebase, nobody's data.
import { useCallback, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../src/index.css';
import { SetCard } from '../src/components/SetCard';

const KEY = 'setEditHarness.sets.v1';
const GLOBAL = 20;

const seed = () => [
  {
    id: 'set-planned-1',
    userId: 'check-uid',
    setNumber: '10316',
    name: 'Rivendell',
    status: 'planned',
    priority: 'medium',
    legoPriceHuf: 149990,
    productImage: null,
    legoUrl: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    theme: 'Icons',
    hasFetchedLegoInfo: true,
    marketPrices: { exchangeRate: 400 },
  },
  {
    id: 'set-ordered-1',
    userId: 'check-uid',
    setNumber: '75192',
    name: 'Millennium Falcon',
    status: 'ordered',
    priority: 'high',
    legoPriceHuf: 249990,
    productImage: null,
    legoUrl: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    theme: 'Star Wars',
    hasFetchedLegoInfo: true,
    orderedPriceHuf: 200000,
    orderedDate: '2026-02-02T00:00:00.000Z',
    quantity: 2,
    marketPrices: { exchangeRate: 400 },
  },
];

const load = () => {
  const text = localStorage.getItem(KEY);
  if (text) return JSON.parse(text);
  const first = seed();
  localStorage.setItem(KEY, JSON.stringify(first));
  return first;
};

const fake = {
  // 'ok' or 'refuse' (permission-denied, a rules refusal).
  mode: 'ok',
  updates: [] as { id: string; updates: Record<string, unknown> }[],
};
(window as unknown as { __fake: typeof fake }).__fake = fake;

const themes = ['Icons', 'Star Wars'];
const getPriceHistory = async () => [];
const onAddPriceHistory = async () => {};
const onDelete = () => {};

function Page() {
  const [sets, setSets] = useState(load);
  const onUpdate = useCallback(async (id: string, updates: Record<string, unknown>) => {
    fake.updates.push({ id, updates });
    if (fake.mode === 'refuse') {
      throw Object.assign(new Error('Missing or insufficient permissions.'), {
        code: 'permission-denied',
      });
    }
    setSets((prev: Record<string, unknown>[]) => {
      const next = prev.map((s) => (s.id === id ? { ...s, ...updates } : s));
      localStorage.setItem(KEY, JSON.stringify(next));
      return next;
    });
  }, []);
  return (
    <main className="p-3 flex flex-col gap-4 max-w-5xl mx-auto">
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
          themes={themes}
          dealThreshold={GLOBAL}
        />
      ))}
    </main>
  );
}

createRoot(document.getElementById('root') as HTMLElement).render(<Page />);
