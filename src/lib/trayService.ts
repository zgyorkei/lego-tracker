/**
 * The installed Chrome app's link to the local service on this PC (pwa-kit/service): while the page is open the service
 * shows the app's tray icon, and the page reports the notification count the icon carries. Where the service does not
 * run (a phone, another machine, the service stopped) nothing happens and nothing is shown or thrown.
 *
 * The icon's menu is the desktop app's tray (desktop/src/main.ts): Open Brick Tracker, Refresh prices now, Settings...,
 * Start with Windows (the service's own start at sign-in) and Quit (Settings... opens the Settings view, LT.PHONE.SETTINGS.MAKE), and its tooltip the page's line about its data
 * (storageSummary.ts). pwa-kit 0.6.0 sends only the count and the actions, so the page posts the menu and the line to
 * the same route itself (desktop-kit's "An app's own menu and tooltip").
 *
 * The name is the service's own key for this app (lower case, digits and hyphens), the "app" field of
 * desktop-kit.app.json (not its tray name, "Brick Tracker"): it names the tray icon and the routes, so do not change
 * it without changing the service's profile. A route under another name is a 404, and the tray never links the page.
 */
import {
  DEFAULT_SERVICE_PORT,
  connectService,
  type ConnectServiceOptions,
  type ServiceAction,
} from 'pwa-kit/service';

export const TRAY_APP_NAME = 'lego-tracker';

/** The menu's quick actions: pages of this app, read by readQuickAction (quickAction.ts). */
export const TRAY_ACTIONS: ServiceAction[] = [
  { id: 'refresh-prices', title: 'Refresh prices now', url: '/?filter=planned&refresh=prices' },
  { id: 'settings', title: 'Settings...', url: '/?open=settings' },
];

/** The menu in the desktop app's order. */
export const TRAY_MENU = [
  'open',
  'action:refresh-prices',
  'action:settings',
  '-',
  'autostart',
  '-',
  'quit',
];

/** How often the page looks whether the menu and the line still have to be sent. */
export const TRAY_CHECK_MS = 2000;

export interface TrayLink {
  /** Tells the service the count when it differs from the last one told. */
  setCount(count: number): void;
  /** Tells the service the tooltip's line when it differs from the last one told. */
  setStatus(status: string): void;
  /** Ends the link: the service counts the page as closed. */
  stop(): void;
}

export interface TrayServiceOptions extends Partial<
  Pick<ConnectServiceOptions, 'fetch' | 'retryMs' | 'port'>
> {
  /** The tooltip's line at the start. */
  status?: string;
  /** A quick action chosen in the menu while the page is open: its address. */
  onQuickAction?: (url: string) => void;
  /** Quit in the menu: the page closes its window. */
  onQuit?: () => void;
  checkMs?: number;
}

/**
 * Connects once and keeps the link open until stop(). The menu and the line are sent on each connect and when the
 * line changes. `fetch`, `retryMs`, `port` and `checkMs` are for a test; the app passes the rest.
 */
export function startTrayService(count: number, options: TrayServiceOptions = {}): TrayLink {
  const { status = '', onQuickAction, onQuit, checkMs = TRAY_CHECK_MS, ...connect } = options;
  const send: typeof fetch = connect.fetch ?? ((input, init) => fetch(input, init));
  const route = `http://127.0.0.1:${connect.port ?? DEFAULT_SERVICE_PORT}/tray/${TRAY_APP_NAME}`;
  const link = connectService({
    app: TRAY_APP_NAME,
    count,
    actions: TRAY_ACTIONS,
    onAction: (action) => {
      if (action.id === 'quit') onQuit?.();
      else if (action.url) onQuickAction?.(action.url);
    },
    ...connect,
  });
  let last = count;
  let line = status;
  let due = true;
  let sending = false;
  let wasConnected = false;
  let stopped = false;
  const extras = async () => {
    const connected = link.connected;
    if (connected && !wasConnected) due = true;
    wasConnected = connected;
    if (!due || !connected || sending || stopped) return;
    sending = true;
    due = false;
    try {
      const res = await send(route, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'omit',
        body: JSON.stringify({ status: line, menu: TRAY_MENU }),
      });
      // a refusal is not tried again until the next change; a service that is going away is
      if (res.status >= 500) due = true;
    } catch {
      due = true;
    } finally {
      sending = false;
    }
  };
  const timer = setInterval(() => void extras(), checkMs);
  return {
    setCount(next) {
      if (next === last) return;
      last = next;
      void link.report({ count: next });
    },
    setStatus(next) {
      if (next === line) return;
      line = next;
      due = true;
      void extras();
    },
    stop() {
      stopped = true;
      clearInterval(timer);
      link.close();
    },
  };
}
