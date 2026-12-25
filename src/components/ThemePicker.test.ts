import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { ThemePicker, ThemePickerView } from './ThemePicker';

type ElProps = {
  onClick?: () => void;
  onSubmit?: (e: { preventDefault: () => void }) => void;
  disabled?: boolean;
  'aria-pressed'?: boolean;
  children?: ReactNode;
};

/** Every element of one type in the (hook-free) picker's element tree. */
function elementsOf(node: ReactNode, type: string): ReactElement<ElProps>[] {
  const found: ReactElement<ElProps>[] = [];
  const walk = (n: ReactNode) => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (!isValidElement<{ children?: ReactNode }>(n)) return;
    if (n.type === type) found.push(n as ReactElement<ElProps>);
    walk(n.props.children);
  };
  walk(node);
  return found;
}

const textOf = (n: ReactNode): string => {
  if (n == null || typeof n === 'boolean') return '';
  if (typeof n === 'string' || typeof n === 'number') return String(n);
  if (Array.isArray(n)) return n.map(textOf).join('');
  if (isValidElement<{ children?: ReactNode }>(n)) return textOf(n.props.children);
  return '';
};

const view = (over: Partial<Parameters<typeof ThemePickerView>[0]> = {}) =>
  ThemePickerView({
    value: 'Star Wars',
    themes: ['Star Wars', 'IDEAS', 'DC / Batman'],
    draft: '',
    onDraftChange: () => {},
    onChoose: () => {},
    ...over,
  });

describe('the card theme picker', () => {
  it('offers Automatic first, then each theme the collection uses, in the given order', () => {
    const buttons = elementsOf(view(), 'button').filter(
      (b) => b.props['aria-pressed'] !== undefined
    );
    expect(buttons.map((b) => textOf(b.props.children))).toEqual([
      'Automatic (from Brickset)',
      'Star Wars',
      'IDEAS',
      'DC / Batman',
    ]);
  });

  it("marks the set's own theme as chosen, whatever its case, and only it", () => {
    const pressed = (value: string | undefined) =>
      elementsOf(view({ value }), 'button')
        .filter((b) => b.props['aria-pressed'] === true)
        .map((b) => textOf(b.props.children));
    expect(pressed('Star Wars')).toEqual(['Star Wars']);
    expect(pressed('ideas')).toEqual(['IDEAS']);
    // no theme yet: Automatic is the chosen one
    expect(pressed(undefined)).toEqual(['Automatic (from Brickset)']);
    expect(pressed('')).toEqual(['Automatic (from Brickset)']);
  });

  it('reports the theme that was pressed, and "" for Automatic', () => {
    const onChoose = vi.fn();
    const [automatic, starWars, ideas] = elementsOf(view({ onChoose }), 'button');
    ideas.props.onClick?.();
    starWars.props.onClick?.();
    automatic.props.onClick?.();
    expect(onChoose.mock.calls.map((c) => c[0])).toEqual(['IDEAS', 'Star Wars', '']);
  });

  it('reports what was typed when the form is sent, without reloading the page', () => {
    const onChoose = vi.fn();
    const [form] = elementsOf(view({ draft: 'Technic', onChoose }), 'form');
    const preventDefault = vi.fn();
    form.props.onSubmit?.({ preventDefault });
    expect(preventDefault).toHaveBeenCalled();
    expect(onChoose).toHaveBeenCalledWith('Technic');
  });

  it('cannot send an empty entry, and cuts what is typed at the stored length', () => {
    const [submit] = elementsOf(view({ draft: '   ' }), 'button').filter(
      (b) => textOf(b.props.children) === 'Use'
    );
    expect(submit.props.disabled).toBe(true);
    const html = renderToStaticMarkup(
      createElement(ThemePicker, { value: undefined, themes: [], onChoose: () => {} })
    );
    expect(html).toMatch(/maxlength="60"/i);
  });

  it('shows a colour dot per theme and no theme list for an empty collection', () => {
    const withThemes = renderToStaticMarkup(view());
    expect(withThemes.match(/border-black shrink-0/g)).toHaveLength(3);
    expect(withThemes).toContain('background:#facc15'); // Star Wars, the design colour
    const without = renderToStaticMarkup(view({ themes: [], value: undefined }));
    expect(without).not.toContain('Themes in your collection');
    expect(without).toContain('Automatic (from Brickset)');
  });
});
