import { RefreshCw } from 'lucide-react';
import { shortCommit } from '../../lib/buildInfo';
import { useStaleBuild } from '../hooks/useStaleBuild';

/**
 * The bar across the top of the page when the server runs a newer build than this window's
 * (LT.THEME.PHONE-MISSING). An installed app that stays in the phone's recent apps keeps its old
 * bundle for ever, so a fix that reached the website (the themes, say) never showed there. It
 * never reloads by itself: a form may be open, and "Reload" is the user's click.
 */
export function NewVersionBarView({
  serverCommit,
  onReload,
}: {
  serverCommit: string;
  onReload: () => void;
}) {
  return (
    <div
      role="status"
      data-testid="new-version-bar"
      className="border-b-4 border-black px-4 py-2 flex flex-wrap items-center gap-3 bg-lego-blue text-white"
    >
      <RefreshCw size={18} className="shrink-0" />
      <p className="font-black text-sm flex-1 min-w-[12rem]">
        A newer version is ready ({shortCommit(serverCommit)}). Reload to use it.
      </p>
      <button
        type="button"
        onClick={onReload}
        className="px-3 py-1 bg-white text-black border-2 border-black rounded font-black text-xs uppercase flex items-center gap-1"
      >
        Reload
      </button>
    </div>
  );
}

/** The bar, shown only while the server has a newer build. */
export function NewVersionBar() {
  const serverCommit = useStaleBuild();
  if (!serverCommit) return null;
  return (
    <NewVersionBarView serverCommit={serverCommit} onReload={() => window.location.reload()} />
  );
}
