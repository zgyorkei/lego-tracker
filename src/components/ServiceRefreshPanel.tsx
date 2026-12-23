import { Loader2, RefreshCcw, Server } from 'lucide-react';
import type { RefreshServiceState } from '../hooks/useRefreshService';
import { lastRunLine, notHereLine, quotaLine, runningLine } from '../lib/localService';

const BUTTON =
  'shrink-0 flex items-center gap-2 bg-white border-2 border-black px-3 py-1 rounded font-black uppercase text-[10px] disabled:opacity-50 disabled:cursor-not-allowed';

/**
 * The website: the local service's 04:00 refresh (when it last ran and how it
 * went, or its progress while it runs) and Refresh now. It never names the PC
 * that does the work: that is not something the user needs.
 */
export function ServiceRefreshPanel({
  service,
  uid,
}: {
  service: RefreshServiceState;
  uid: string | null;
}) {
  const { view, status, error, starting } = service;
  if (!view) return null;

  if (view.kind !== 'here') {
    return (
      <p role="status" className="mb-4 flex items-center gap-2 text-[11px] font-bold text-gray-600">
        <Server size={14} className="shrink-0" /> {notHereLine(view)}
      </p>
    );
  }

  const running = status?.running ?? null;
  const quota = quotaLine(status);
  const other = status?.account && uid && status.account.uid !== uid ? status.account : null;
  return (
    <div
      role="status"
      className="mb-4 bg-white border-2 border-black rounded-lg px-3 py-2 shadow-[2px_2px_0px_0px_rgba(0,0,0,1)] flex flex-col gap-1"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-xs font-bold">
          <Server size={14} className="shrink-0" />
          {running ? (
            <span>{runningLine(running)}</span>
          ) : (
            <span>{lastRunLine(status?.lastRun ?? null)}</span>
          )}
        </p>
        <button
          onClick={() => void service.refreshNow()}
          disabled={starting || running != null || quota != null}
          className={BUTTON}
          title={quota ?? "Refresh every set's prices now"}
        >
          {starting || running ? (
            <Loader2 size={12} className="animate-spin" />
          ) : (
            <RefreshCcw size={12} />
          )}
          Refresh now
        </button>
      </div>
      {quota && <p className="text-[11px] font-bold text-gray-700">{quota}</p>}
      {other && (
        <p className="text-[11px] font-bold text-gray-700 flex flex-wrap items-center gap-2">
          {other.from === 'environment'
            ? "This PC's BRICK_TRACKER_UID names another account, so the service refreshes that one."
            : 'The local service refreshes another account.'}
          {other.from === 'app' && (
            <button onClick={() => void service.refreshThisAccount()} className={BUTTON}>
              Refresh this account instead
            </button>
          )}
        </p>
      )}
      {error && <p className="text-[11px] font-bold text-lego-red">{error}</p>}
    </div>
  );
}
