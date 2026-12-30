import { backfillLine, type BackfillStatus } from '../lib/themeBackfill';

/**
 * The line under the toolbar that says where the themes of the sets stand (LT.THEME.PHONE-MISSING):
 * "Reading themes: 3 of 41", the reason the fill stopped, or how many sets have no theme yet, with
 * "Read themes now" to start a pass at once. Before this the fill was silent, so on a phone "no
 * theme" and "not tried yet" looked alike. Nothing shows when no set waits for a theme and nothing
 * went wrong.
 */
export function ThemeBackfillLineView({
  status,
  onStart,
}: {
  status: BackfillStatus;
  onStart: () => void;
}) {
  const line = backfillLine(status);
  if (!line) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="theme-backfill-line"
      data-tone={line.tone}
      className={`mb-4 flex flex-wrap items-center gap-3 rounded-lg border-2 border-black px-3 py-2 text-xs font-bold ${
        line.tone === 'problem' ? 'bg-red-50 text-red-700' : 'bg-white text-gray-700'
      }`}
    >
      <span className="min-w-[12rem] flex-1">{line.text}</span>
      {line.canStart && (
        <button
          type="button"
          onClick={onStart}
          className="px-3 py-1 bg-white text-black border-2 border-black rounded font-black text-xs uppercase shadow-[2px_2px_0px_0px_rgba(0,0,0,1)] hover:shadow-none hover:translate-x-[2px] hover:translate-y-[2px] transition-all"
        >
          Read themes now
        </button>
      )}
    </div>
  );
}
