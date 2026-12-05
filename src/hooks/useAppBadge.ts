import { useEffect } from 'react';
import { clearBadge, setBadge } from 'pwa-kit/badge';

/**
 * The count on the installed Chrome app's icon (pwa-kit/badge, the Badging API): the number, or the badge taken off at
 * zero. `null` means the count is not known (still loading, or not for this build), and the icon is left as it was.
 * A browser without the Badging API, or a tab that is not an installed app, takes no badge and nothing else changes.
 */
export function useAppBadge(count: number | null): void {
  useEffect(() => {
    if (count === null) return;
    void (count > 0 ? setBadge(count) : clearBadge());
  }, [count]);
}
