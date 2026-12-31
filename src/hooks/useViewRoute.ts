import { useCallback, useEffect, useState } from 'react';
import { addressOfView, viewFromPath, type AppView } from '../lib/viewRoute';

/**
 * The current view, kept in step with the address (LT.PHONE.SETTINGS.MAKE). `setView` is stable, shows the view at
 * once and pushes a history entry only when the address is not already the view's, so the browser's Back goes from
 * Settings (or Magazines, or Deals) to the sets and Forward comes back. Back and Forward (popstate) set the view from
 * the address. No polling and no timer.
 */
export function useViewRoute(): [AppView, (next: AppView) => void] {
  const [view, setViewState] = useState<AppView>(() => viewFromPath(window.location.pathname));

  useEffect(() => {
    const onPop = () => setViewState(viewFromPath(window.location.pathname));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const setView = useCallback((next: AppView) => {
    setViewState(next);
    if (viewFromPath(window.location.pathname) === next) return;
    window.history.pushState(
      null,
      '',
      addressOfView(next, window.location.search, window.location.hash)
    );
  }, []);

  return [view, setView];
}
