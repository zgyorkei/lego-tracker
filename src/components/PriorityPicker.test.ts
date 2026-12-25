import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Priority } from '../types';
import { PriorityPicker } from './PriorityPicker';

type ButtonProps = { onClick: () => void; children?: ReactNode; disabled?: boolean };

/** The buttons of the picker's element tree (a plain function component with no hooks). */
function buttonsOf(node: ReactNode): ReactElement<ButtonProps>[] {
  const found: ReactElement<ButtonProps>[] = [];
  const walk = (n: ReactNode) => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (!isValidElement<{ children?: ReactNode }>(n)) return;
    if (n.type === 'button') found.push(n as ReactElement<ButtonProps>);
    walk(n.props.children);
  };
  walk(node);
  return found;
}

const pressedOf = (markup: string) =>
  [...markup.matchAll(/<button[^>]*aria-pressed="(true|false)"[^>]*>(.*?)<\/button>/g)].map(
    (m) => ({ pressed: m[1] === 'true', text: m[2] })
  );

describe('the low / medium / high control', () => {
  it('shows the three priorities in the add form order, as three equal cells', () => {
    const html = renderToStaticMarkup(
      createElement(PriorityPicker, { value: 'medium', onChange: () => {} })
    );
    expect(pressedOf(html).map((b) => b.text)).toEqual(['low', 'medium', 'high']);
    expect(html).toContain('grid grid-cols-3 gap-2');
    expect(html).toContain('role="group"');
    // the add form's button look: bordered, small uppercase
    expect(html.match(/border-2 border-black font-black text-\[10px\] uppercase/g)).toHaveLength(3);
  });

  it.each(['low', 'medium', 'high'] as Priority[])('marks %s as chosen, and only it', (value) => {
    const html = renderToStaticMarkup(createElement(PriorityPicker, { value, onChange: () => {} }));
    expect(
      pressedOf(html)
        .filter((b) => b.pressed)
        .map((b) => b.text)
    ).toEqual([value]);
  });

  it('colours the chosen priority as the add form and the card badge do', () => {
    const colour = (value: Priority) =>
      renderToStaticMarkup(createElement(PriorityPicker, { value, onChange: () => {} }));
    expect(colour('high')).toContain('bg-red-500 text-white');
    expect(colour('medium')).toContain('bg-orange-400 text-white');
    expect(colour('low')).toContain('bg-gray-400 text-white');
  });

  it('marks none for a set that has no priority', () => {
    const html = renderToStaticMarkup(
      createElement(PriorityPicker, { value: undefined, onChange: () => {} })
    );
    expect(pressedOf(html).some((b) => b.pressed)).toBe(false);
  });

  it('reports the pressed priority', () => {
    const onChange = vi.fn();
    const tree = PriorityPicker({ value: 'low', onChange });
    const [low, medium, high] = buttonsOf(tree);
    high.props.onClick();
    medium.props.onClick();
    low.props.onClick();
    expect(onChange.mock.calls.map((c) => c[0])).toEqual(['high', 'medium', 'low']);
  });

  it('is disabled as a whole while the add form searches', () => {
    const tree = PriorityPicker({ value: 'low', onChange: () => {}, disabled: true });
    expect(buttonsOf(tree).every((b) => b.props.disabled === true)).toBe(true);
  });
});
