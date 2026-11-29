/**
 * The installed Chrome app's link to the local service on this PC (pwa-kit/service): while the page is open the service
 * shows the app's tray icon, and the page reports the notification count the icon carries. Where the service does not
 * run (a phone, another machine, the service stopped) nothing happens and nothing is shown or thrown.
 *
 * The name is the service's own key for this app (lower case, digits and hyphens): it names the tray icon and the
 * routes, so do not change it without changing the service's profile.
 */
import { connectService, type ConnectServiceOptions } from 'pwa-kit/service';

export const TRAY_APP_NAME = 'bricktracker';

/** The notification count the tray icon shows: none is defined for Brick Tracker yet (CHROME.LT.COUNT defines it). */
export const TRAY_COUNT = 0;

export interface TrayLink {
  /** Tells the service the count when it differs from the last one told. */
  setCount(count: number): void;
  /** Ends the link: the service counts the page as closed. */
  stop(): void;
}

/**
 * Connects once and keeps the link open until stop(). `options` is for a test (a fake fetch, a short retry); the app
 * passes none.
 */
export function startTrayService(
  count: number,
  options: Partial<ConnectServiceOptions> = {}
): TrayLink {
  const link = connectService({ app: TRAY_APP_NAME, count, ...options });
  let last = count;
  return {
    setCount(next) {
      if (next === last) return;
      last = next;
      void link.report({ count: next });
    },
    stop() {
      link.close();
    },
  };
}
