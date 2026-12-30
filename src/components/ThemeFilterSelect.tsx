import {
  ALL_THEMES,
  NO_THEME,
  themeOptionLabel,
  type ThemeSelectOptions,
} from '../../lib/themes';

/**
 * LT.THEME-FILTER: narrows the sets list to one LEGO theme (the user's pick A, a select like the sort
 * one). The counts follow the status filter: `options` is built from the sets that filter shows.
 *
 * LT.THEME.PHONE-MISSING: it shows whenever the list has a set (`scopedCount` > 0), not only once one
 * of them has a theme. It used to wait for the first theme, so a collection whose themes had not been
 * read yet (a phone running an old bundle, a refused write) showed no filter and no sign that the
 * feature existed. With no theme yet it holds "All themes" and "No theme yet (n)". It stays while a
 * theme is chosen (`value`), so the choice can be undone, and hides only on an empty list.
 */
export function ThemeFilterSelect({
  scopedCount,
  options,
  value,
  onChange,
}: {
  /** How many sets the status filter shows (before the theme narrows them). */
  scopedCount: number;
  options: ThemeSelectOptions;
  value: string;
  onChange: (choice: string) => void;
}) {
  if (scopedCount <= 0 && value === ALL_THEMES) return null;
  return (
    <select
      aria-label="Filter by theme"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="px-3 py-2 text-xs font-black uppercase rounded-lg border-2 border-black shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] bg-white cursor-pointer hover:bg-gray-50 focus:outline-none max-w-full max-md:flex-1 max-md:min-w-[9rem]"
    >
      <option value={ALL_THEMES}>All themes</option>
      {options.themes.map((t) => (
        <option key={t.theme} value={t.theme}>
          {themeOptionLabel(t)}
        </option>
      ))}
      {(options.withoutTheme > 0 || value === NO_THEME) && (
        <option value={NO_THEME}>No theme yet ({options.withoutTheme})</option>
      )}
    </select>
  );
}
