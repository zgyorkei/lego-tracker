import { Modal } from './Modal';
import { BUILD_LABEL } from '../lib/build';
import type { DataSource, SourcePreference } from '../lib/dataSource';
import { newestPriceRefresh, shortWhen } from '../lib/storageSummary';
import type { LegoSet } from '../types';

interface Props {
  onClose: () => void;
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
}

/**
 * The website's storage dialog, what the tray menu's Settings... opens: where this device reads the sets from, how
 * it stands, and the Data choice.
 */
export function WebStorageDialog(p: Props) {
  const newest = newestPriceRefresh(p.sets);
  return (
    <Modal onClose={p.onClose} label="Where your sets are" className="w-full max-w-lg">
      <div className="bg-white border-4 border-black rounded-xl p-6 shadow-[4px_4px_0px_0px_rgba(0,0,0,1)]">
        <h2 className="text-xl font-black uppercase mb-1">Where your sets are</h2>
        <p className="text-sm text-gray-600 mb-4">
          {p.source === 'drive'
            ? 'This device shows the copy your desktop app keeps on its PC, through your Google Drive. Changes made here reach the desktop in batches and show here once it has taken them.'
            : 'This device reads and writes your sets, price history and settings in Firebase, live on every device you sign in on.'}
          {p.switched &&
            " Firebase failed, so Auto moved to the desktop's copy until you switch back."}
        </p>

        {p.problem && (
          <p
            role="alert"
            className="mb-4 border-2 border-lego-red bg-red-50 rounded-lg p-3 font-bold text-sm"
          >
            {p.problem}
          </p>
        )}

        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="font-bold">Sets</dt>
          <dd>{p.signedIn ? p.sets.length : 'not signed in'}</dd>
          <dt className="font-bold">Prices refreshed</dt>
          <dd>{newest === null ? 'not yet' : shortWhen(newest)}</dd>
          <dt className="font-bold">Version</dt>
          <dd className="font-mono text-xs">{BUILD_LABEL}</dd>
          {p.source === 'firestore' && p.projectId && (
            <>
              <dt className="font-bold">Firebase project</dt>
              <dd className="break-all font-mono text-xs">{p.projectId}</dd>
            </>
          )}
          <dt className="font-bold">Connection</dt>
          <dd>{p.online ? 'online' : 'offline'}</dd>
        </dl>

        {p.canChoose && (
          <div className="mt-4">
            <label htmlFor="storage-data-source" className="block font-bold text-sm mb-1">
              Where your sets come from on this device
            </label>
            <select
              id="storage-data-source"
              value={p.preference}
              onChange={(e) => p.onPreference(e.target.value as SourcePreference)}
              className="px-2 py-1.5 bg-gray-100 border-2 border-black rounded font-black text-xs uppercase cursor-pointer outline-none hover:bg-gray-200 transition-colors"
            >
              <option value="auto">Auto</option>
              <option value="firebase">Firebase</option>
              <option value="desktop">Desktop copy</option>
            </select>
          </div>
        )}

        <div className="mt-6 flex justify-end">
          <button
            onClick={p.onClose}
            className="px-4 py-2 border-2 border-black rounded font-black uppercase text-xs bg-white"
          >
            Close
          </button>
        </div>
      </div>
    </Modal>
  );
}
