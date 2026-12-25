import { useState, type FormEvent } from 'react';
import { THEME_MAX_LENGTH, themeColor, themeKey } from '../../lib/themes';

interface ThemePickerViewProps {
  /** The set's own theme; empty when it has none yet (it is filed by the next details lookup). */
  value: string | undefined;
  /** The themes the collection already uses, in the spelling it uses. */
  themes: readonly string[];
  /** What is typed in the "other theme" field. */
  draft: string;
  onDraftChange: (text: string) => void;
  /** The chosen or typed theme; '' for "Automatic" (back to the theme Brickset names). */
  onChoose: (theme: string) => void;
}

const BUTTON =
  'py-2 px-3 rounded-lg border-2 border-black font-black text-[11px] uppercase text-left transition-all';

/**
 * The card's Theme dialog (LT.THEME-FILTER): pick one of the themes the collection
 * already uses, type a new one, or let Brickset name it again ("Automatic").
 * Plain, hook-free markup, so its behaviour is tested by calling it; `ThemePicker`
 * keeps the typed text.
 */
export function ThemePickerView({
  value,
  themes,
  draft,
  onDraftChange,
  onChoose,
}: ThemePickerViewProps) {
  const current = themeKey(value);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onChoose(draft);
  };
  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        aria-pressed={current === ''}
        onClick={() => onChoose('')}
        className={`${BUTTON} ${
          current === '' ? 'bg-lego-yellow text-black' : 'bg-white text-gray-500 hover:bg-gray-50'
        }`}
      >
        Automatic (from Brickset)
      </button>

      {themes.length > 0 && (
        <div
          role="group"
          aria-label="Themes in your collection"
          className="flex flex-col gap-2 max-h-56 overflow-y-auto pr-1"
        >
          {themes.map((theme) => (
            <button
              key={theme}
              type="button"
              aria-pressed={themeKey(theme) === current}
              onClick={() => onChoose(theme)}
              className={`${BUTTON} inline-flex items-center gap-2 ${
                themeKey(theme) === current
                  ? 'bg-lego-yellow text-black'
                  : 'bg-white text-gray-700 hover:bg-gray-50'
              }`}
            >
              <span
                aria-hidden="true"
                className="inline-block w-2.5 h-2.5 rounded-full border border-black shrink-0"
                style={{ background: themeColor(theme) }}
              />
              {theme}
            </button>
          ))}
        </div>
      )}

      <form onSubmit={submit} className="flex gap-2 mt-1">
        <input
          type="text"
          value={draft}
          maxLength={THEME_MAX_LENGTH}
          onChange={(e) => onDraftChange(e.target.value)}
          placeholder="Another theme"
          aria-label="Another theme"
          className="flex-1 min-w-0 px-3 py-2 text-xs font-bold rounded-lg border-2 border-black bg-white focus:outline-none"
        />
        <button
          type="submit"
          disabled={draft.trim() === ''}
          className="px-3 py-2 rounded-lg border-2 border-black bg-lego-blue text-white font-black text-[11px] uppercase disabled:opacity-50"
        >
          Use
        </button>
      </form>
    </div>
  );
}

interface ThemePickerProps {
  value: string | undefined;
  themes: readonly string[];
  onChoose: (theme: string) => void;
}

export function ThemePicker({ value, themes, onChoose }: ThemePickerProps) {
  const [draft, setDraft] = useState('');
  return (
    <ThemePickerView
      value={value}
      themes={themes}
      draft={draft}
      onDraftChange={setDraft}
      onChoose={onChoose}
    />
  );
}
