import { useEffect, useRef } from 'react';
import { startTrayService, type TrayLink } from '../lib/trayService';

/**
 * While `enabled`, tells the local service on this PC the app is open (its tray icon) and keeps it told the
 * notification `count`. The link opens once per enabled spell and closes when it ends or the page goes away; a
 * count that changes is sent on the open link. Not enabled in the desktop app (Electron has its own tray) or in demo mode.
 */
export function useTrayService(enabled: boolean, count: number): void {
  const link = useRef<TrayLink | null>(null);
  const latest = useRef(count);
  latest.current = count;

  useEffect(() => {
    if (!enabled) return;
    const opened = startTrayService(latest.current);
    link.current = opened;
    return () => {
      opened.stop();
      link.current = null;
    };
  }, [enabled]);

  useEffect(() => {
    link.current?.setCount(count);
  }, [count, enabled]);
}
