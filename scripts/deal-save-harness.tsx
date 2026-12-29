// LT.DEAL-SAVE-PHONE: a page for scripts/deal-save-check.cjs only (not part of the app, not built, not
// type-checked: scripts/ is outside tsconfig). It mounts the REAL useDealThreshold hook, DealStepper and
// DealThresholdDialog over a fake backend that the check controls through window.__fake, so the browser
// check can see what reaches "the account" without Firebase or anybody's data.
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../src/index.css';
import { useDealThreshold } from '../src/hooks/useDealThreshold';
import { DealStepper, DealThresholdDialog } from '../src/components/DealThreshold';

const fake = {
  // What the account holds (an older value than the one typed, to catch a stored value replacing it).
  stored: 20,
  // 'ok', 'refuse' (permission-denied, a rules refusal) or 'offline' (never answers).
  mode: 'ok',
  saves: [],
  setSaves: [],
  listener: null,
};
window.__fake = fake;

const backend = {
  capabilities: { registries: false, publicPlannedList: false, firestoreWorker: false },
  subscribeSets: () => () => {},
  addSet: async () => {},
  updateSet: async () => {},
  deleteSet: async () => {},
  addPriceHistory: async () => {},
  getPriceHistory: async () => [],
  subscribePriceSources: () => () => {},
  savePriceSources: async () => {},
  subscribeDealThreshold(onThreshold) {
    fake.listener = onThreshold;
    onThreshold(fake.stored);
    return () => {
      fake.listener = null;
    };
  },
  saveDealThreshold(value) {
    fake.saves.push(value);
    if (fake.mode === 'refuse') {
      return Promise.reject(
        Object.assign(new Error('Missing or insufficient permissions.'), {
          code: 'permission-denied',
        })
      );
    }
    if (fake.mode === 'offline') return new Promise(() => {});
    fake.stored = value;
    return Promise.resolve();
  },
};

const ownSet = {
  id: 'set-1',
  setNumber: '10316',
  name: 'Rivendell',
  legoPriceHuf: 0,
  status: 'planned',
};

function Global() {
  const { threshold, setThreshold, error } = useDealThreshold(backend, false, 'check-uid');
  return (
    <section aria-label="Global" className="p-4">
      <DealStepper value={threshold} onChange={setThreshold} label="global deal percentage" />
      <output data-testid="global-value">{threshold}</output>
      {error && (
        <p role="alert" data-testid="global-error" className="text-red-600 font-bold text-xs">
          {error}
        </p>
      )}
    </section>
  );
}

function Own() {
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState(null);
  const [set, setSet] = useState(ownSet);
  const onUpdate = async (id, updates) => {
    fake.setSaves.push({ id, updates });
    if (fake.mode === 'refuse') {
      throw Object.assign(new Error('Missing or insufficient permissions.'), {
        code: 'permission-denied',
      });
    }
    setSet((s) => ({ ...s, ...updates }));
  };
  return (
    <section aria-label="Own" className="p-4">
      <button type="button" onClick={() => setOpen(true)}>
        Change this set
      </button>
      <output data-testid="own-value">{String(set.dealThreshold ?? 'none')}</output>
      {message && (
        <p role="alert" data-testid="own-error" className="text-red-600 font-bold text-xs">
          {message}
        </p>
      )}
      {open && (
        <DealThresholdDialog
          set={set}
          global={20}
          onClose={() => setOpen(false)}
          onUpdate={onUpdate}
          onError={setMessage}
        />
      )}
    </section>
  );
}

function Page() {
  // "Leave" unmounts the global part, as leaving the page does.
  const [shown, setShown] = useState(true);
  return (
    <main>
      <button type="button" onClick={() => setShown((s) => !s)}>
        {shown ? 'Leave' : 'Come back'}
      </button>
      {shown && <Global />}
      <Own />
    </main>
  );
}

createRoot(document.getElementById('root')).render(<Page />);
