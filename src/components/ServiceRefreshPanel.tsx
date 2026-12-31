import { Loader2, RefreshCcw, Server } from 'lucide-react';
import type { RefreshServiceState } from '../hooks/useRefreshService';
import { onPhoneDevice } from '../lib/device';
import {
  PAGE_RUNNING_LINE,
  notHereLine,
  quotaLine,
  runningLine,
  stripRunLine,
  type StripPageRefresh,
} from '../lib/localService';

const BUTTON =
  'shrink-0 flex items-center gap-2 bg-white border-2 border-black px-3 py-1 rounded font-black uppercase text-[10px] disabled:opacity-50 disabled:cursor-not-allowed';

/**
 * The website: the local service's 04:00 refresh (when it last ran and how it
 * went, or its progress while it runs) and Refresh now. It never names the PC
 * that does the work: that is not something the user needs.
 *
 * Refresh now runs the page's own Update All path (`pageRefresh`, LT.REFRESH-STRIP.429)
 * whenever the page has planned sets loaded: that path reads nothing from Firestore
 * and keeps its writes for later when Firestore is refusing (the free quota), where the
 * service's own refresh reads the whole account first and fails. Without `pageRefresh`
 * (no planned sets on the page) the service's refresh is asked, as before, and waits
 * while the quota is used up.
 */
export function ServiceRefreshPanel({
  service,
  uid,
  pageRefresh,
  phone = onPhoneDevice(),
}: {
  service: RefreshServiceState;
  uid: string | null;
  pageRefresh?: StripPageRefresh;
  /**
   * The page is open on a phone or a tablet (LT.PHONE.SERVICE-LINE-HIDE): such a device never has the local
   * service, so the panel, which is all about the service on a PC, is not shown. Decided by the device
   * (`onPhoneDevice`), never by the window's width.
   */
  phone?: boolean;
}) {
  const { view, status, error, starting } = service;
  if (phone || !view) return null;

  if (view.kind !== 'here') {
    return (
      <p role="status" className="mb-4 flex items-center gap-2 text-[11px] font-bold text-gray-600">
        <Server size={14} className="shrink-0" /> {notHereLine(view)}
      </p>
    );
  }

  const running = status?.running ?? null;
  const pageBusy = pageRefresh?.busy === true;
  const quota = quotaLine(status);
  // The service's refresh would only be refused while the quota is out; the page's is not.
  const blocked = quota != null && !pageRefresh;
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
          ) : pageBusy ? (
            <span>{PAGE_RUNNING_LINE}</span>
          ) : (
            <span>{stripRunLine(pageRefresh?.last ?? null, status?.lastRun ?? null)}</span>
          )}
        </p>
        <button
          onClick={() => (pageRefresh ? pageRefresh.run() : void service.refreshNow())}
          disabled={starting || running != null || pageBusy || blocked}
          className={BUTTON}
          title={
            quota && pageRefresh
              ? 'Prices are read in this window and saved on this device, then sent when Firebase answers'
              : (quota ?? "Refresh every set's prices now")
          }
        >
          {starting || running || pageBusy ? (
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
