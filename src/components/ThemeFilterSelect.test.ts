import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ALL_THEMES, NO_THEME, themeSelectOptions } from '../../lib/themes';
import { ThemeFilterSelect } from './ThemeFilterSelect';

type Themed = { theme?: string };

const render = (sets: Themed[], value: string = ALL_THEMES) =>
  renderToStaticMarkup(
    createElement(ThemeFilterSelect, {
      scopedCount: sets.length,
      options: themeSelectOptions(sets, value),
      value,
      onChange: () => {},
    })
  );

describe('the theme filter select (LT.THEME.PHONE-MISSING)', () => {
  it('shows with "No theme yet (n)" when no set has a theme yet', () => {
    const html = render([{}, { theme: '' }, {}]);
    expect(html).toContain('aria-label="Filter by theme"');
    expect(html).toContain('All themes');
    expect(html).toContain('No theme yet (3)');
  });

  it('lists the themes with their counts once the sets have them', () => {
    const html = render([{ theme: 'Star Wars' }, { theme: 'Star Wars' }, { theme: 'Ideas' }, {}]);
    expect(html).toContain('Star Wars');
    expect(html).toContain('Ideas');
    expect(html).toContain('No theme yet (1)');
  });

  it('leaves out "No theme yet" when every set has a theme', () => {
    const html = render([{ theme: 'Star Wars' }, { theme: 'Ideas' }]);
    expect(html).toContain('aria-label="Filter by theme"');
    expect(html).not.toContain('No theme yet');
  });

  it('shows nothing for an empty list with all themes', () => {
    expect(render([])).toBe('');
  });

  it('stays for an empty list while a theme is chosen, so the choice can be undone', () => {
    const html = render([], 'Star Wars');
    expect(html).toContain('aria-label="Filter by theme"');
    expect(html).toContain('All themes');
    expect(html).toContain('Star Wars');
  });

  it('keeps "No theme yet" in the list while it is chosen, even with none left', () => {
    const html = render([], NO_THEME);
    expect(html).toContain('No theme yet (0)');
  });

  it('writes no dash', () => {
    expect(render([{}, { theme: 'Ideas' }])).not.toMatch(/[\u2013\u2014]/);
  });
});
