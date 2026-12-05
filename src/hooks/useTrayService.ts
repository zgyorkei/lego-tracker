import { useEffect, useRef } from 'react';
import { startTrayService, type TrayLink } from '../lib/trayService';

export interface TrayHandlers {
  /** A quick action from the tray menu while the page is open: its address. */
  onQuickAction: (url: string) => void;
  /** Quit in the tray menu. */
  onQuit: () => void;
}

/**
 * While `enabled`, tells the local service on this PC the app is open (its tray icon) and keeps it told the
 * notification `count` and the tooltip's `status`. The link opens once per enabled spell and closes when it ends or
 * the page goes away; a count or status that changes is sent on the open link, and the latest handlers answer the
 * menu. Not enabled in the desktop app (Electron has its own tray) or in demo mode.
 */
export function useTrayService(
  enabled: boolean,
  count: number,
  status: string,
  handlers: TrayHandlers
): void {
  const link = useRef<TrayLink | null>(null);
  const latest = useRef({ count, status, handlers });
  latest.current = { count, status, handlers };

  useEffect(() => {
    if (!enabled) return;
    const opened = startTrayService(latest.current.count, {
      status: latest.current.status,
      onQuickAction: (url) => latest.current.handlers.onQuickAction(url),
      onQuit: () => latest.current.handlers.onQuit(),
    });
    link.current = opened;
    return () => {
      opened.stop();
      link.current = null;
    };
  }, [enabled]);

  useEffect(() => {
    link.current?.setCount(count);
  }, [count, enabled]);

  useEffect(() => {
    link.current?.setStatus(status);
  }, [status, enabled]);
}
