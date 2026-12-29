// LT.PRICE-ORDER: a page for scripts/price-order-check.cjs only (not part of the app, not built, not
// type-checked: scripts/ is outside tsconfig). It mounts the REAL SetCard for two planned sets over
// nine watched sources: the first set has prices for some of them, which the check changes through
// window.__fake.setPrices (a refresh landing), the second has none. No Firebase, nobody's data.
import { useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../src/index.css';
import { SetCard } from '../src/components/SetCard';

const source = (id: string, name: string, currency = 'HUF') => ({
  id,
  name,
  urlTemplate: `https://${id}.test/search?q={setNumber}`,
  currency,
  color: '#555555',
});

// The user's source list, in its order. The long names are there to see a name wrap: the priced
// Jatekshop one in its tile, the unpriced last one in the "No price" tile.
const sources = [
  source('bricklink', 'BrickLink', 'EUR'),
  source('amazon', 'Amazon EU', 'EUR'),
  source('kocka', 'kocka.hu'),
  source('kockaaruhaz', 'kockaaruhaz.hu'),
  source('tesco', 'Tesco'),
  source('alza', 'alza.hu'),
  source('arukereso', 'Arukereso'),
  source('jatekshop', 'Jatekshop Budapest Belvaros Outlet'),
  source('legoshop', 'LEGO Shop'),
  source('outlet', 'Brickoutlet Budapest Belvaros Webshop'),
];

const quote = (id: string, priceHuf: number) => ({
  price: priceHuf,
  priceHuf,
  store: sources.find((s) => s.id === id)?.name,
  url: `https://${id}.test/10316`,
});

const base = (id: string, number: string, name: string, marketPrices: Record<string, unknown>) => ({
  id,
  userId: 'check-uid',
  setNumber: number,
  name,
  status: 'planned',
  priority: 'medium',
  legoPriceHuf: 149990,
  productImage: null,
  legoUrl: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  theme: 'Icons',
  hasFetchedLegoInfo: true,
  marketPrices,
});

// Amazon, Tesco, Arukereso, Jatekshop and LEGO Shop have a price; the other five have none.
// Tesco's is 33% under lego.com, which turns its tile green (the deal colouring).
const FIRST = () => ({
  exchangeRate: 400,
  error: false,
  amazon: quote('amazon', 139000),
  tesco: quote('tesco', 99990),
  arukereso: quote('arukereso', 145000),
  jatekshop: quote('jatekshop', 148000),
  legoshop: quote('legoshop', 149990),
});

const fake = {
  setPrices: (_marketPrices: Record<string, unknown>) => {},
  firstPrices: FIRST,
  quote,
};
(window as unknown as { __fake: typeof fake }).__fake = fake;

const themes = ['Icons'];
const getPriceHistory = async () => [];
const onAddPriceHistory = async () => {};
const onDelete = () => {};

function Page() {
  const [first, setFirst] = useState(() => base('set-1', '10316', 'Rivendell', FIRST()));
  const [second] = useState(() =>
    base('set-2', '75192', 'Millennium Falcon', { exchangeRate: 400, error: false })
  );
  useEffect(() => {
    fake.setPrices = (marketPrices) => setFirst((s) => ({ ...s, marketPrices }));
  }, []);
  const onUpdate = useCallback(async () => {}, []);
  return (
    <main className="p-3 flex flex-col gap-4 max-w-5xl mx-auto">
      {[first, second].map((set) => (
        <SetCard
          key={set.id}
          set={set as never}
          onUpdate={onUpdate as never}
          onDelete={onDelete}
          getPriceHistory={getPriceHistory}
          onAddPriceHistory={onAddPriceHistory}
          priceSources={sources as never}
          displayCurrency="HUF"
          exchangeRates={null}
          themes={themes}
          dealThreshold={20}
        />
      ))}
    </main>
  );
}

createRoot(document.getElementById('root') as HTMLElement).render(<Page />);
