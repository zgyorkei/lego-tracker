import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { filterSetsByStatus, STATUS_FILTERS, type StatusFilter } from '../lib/statusFilter';
import { StatusFilterBottomBar, StatusFilterSwitch } from './StatusFilterBar';

type Press = (filter: StatusFilter) => void;

/** The buttons of a component's element tree, in order (both components are plain function components with no hooks). */
function buttonsOf(node: ReactNode): ReactElement<{
  onClick: () => void;
  'aria-pressed': boolean;
  children?: ReactNode;
}>[] {
  const found: ReactElement<{
    onClick: () => void;
    'aria-pressed': boolean;
    children?: ReactNode;
  }>[] = [];
  const walk = (n: ReactNode) => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (!isValidElement<{ children?: ReactNode }>(n)) return;
    if (n.type === 'button') found.push(n as (typeof found)[number]);
    walk(n.props.children);
  };
  walk(node);
  return found;
}

/** The text a node shows (strings only; an icon contributes none). */
function textOf(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (isValidElement<{ children?: ReactNode }>(node)) return textOf(node.props.children);
  return '';
}

const pressedOf = (markup: string) =>
  [...markup.matchAll(/<button[^>]*aria-pressed="(true|false)"[^>]*>(.*?)<\/button>/g)].map(
    (m) => ({
      pressed: m[1] === 'true',
      text: m[2].replace(/<[^>]+>/g, ''),
    })
  );

describe('the phone bottom bar', () => {
  it('is a nav fixed to the foot of the window, shown below 768 px only', () => {
    const html = renderToStaticMarkup(
      createElement(StatusFilterBottomBar, { filter: 'all', onChange: () => {} })
    );
    expect(html).toMatch(/^<nav /);
    expect(html).toContain('aria-label="Filter sets by status"');
    // phone only: hidden from md up, fixed to the bottom edge, full width
    expect(html).toMatch(/class="[^"]*\bmd:hidden\b/);
    expect(html).toMatch(/class="[^"]*\bfixed\b/);
    expect(html).toMatch(/class="[^"]*\binset-x-0\b/);
    expect(html).toMatch(/class="[^"]*\bbottom-0\b/);
    // the home bar of a notched phone keeps off the labels (SmakMal's padding)
    expect(html).toContain('pb-[max(0.875rem,env(safe-area-inset-bottom))]');
    // it stays below the modals (z-50)
    expect(html).toMatch(/class="[^"]*\bz-40\b/);
  });

  it('shows All, Planned and Purchased as an icon over a word, three equal cells', () => {
    const html = renderToStaticMarkup(
      createElement(StatusFilterBottomBar, { filter: 'all', onChange: () => {} })
    );
    expect(pressedOf(html).map((b) => b.text)).toEqual(['All', 'Planned', 'Purchased']);
    expect(html.match(/<svg /g)).toHaveLength(3);
    expect(html.match(/\bflex-1\b/g)).toHaveLength(3);
    expect(html.match(/\bmin-h-12\b/g)).toHaveLength(3);
  });

  it.each(STATUS_FILTERS.map((o) => [o.id, o.label] as const))(
    'marks %s as the active cell, and only it',
    (id, label) => {
      const html = renderToStaticMarkup(
        createElement(StatusFilterBottomBar, { filter: id, onChange: () => {} })
      );
      const buttons = pressedOf(html);
      expect(buttons.filter((b) => b.pressed).map((b) => b.text)).toEqual([label]);
    }
  );

  it('gives each cell its own colour when it is the active one', () => {
    const colour = (filter: StatusFilter) =>
      renderToStaticMarkup(createElement(StatusFilterBottomBar, { filter, onChange: () => {} }));
    expect(colour('all')).toContain('bg-lego-blue text-white border-black');
    expect(colour('planned')).toContain('bg-lego-yellow text-black border-black');
    expect(colour('ordered')).toContain('bg-green-500 text-white border-black');
  });

  // LT.PHONE.SETTINGS.MAKE: Magazines leaves the phone's top bar for a fourth cell here ("bottom bar").
  it('has no Magazines cell unless asked, and keeps its name', () => {
    const html = renderToStaticMarkup(
      createElement(StatusFilterBottomBar, { filter: 'all', onChange: () => {} })
    );
    expect(html).not.toContain('Magazines');
    expect(html).toContain('aria-label="Filter sets by status"');
  });

  it('adds Magazines as a fourth cell, lit only while its view shows', () => {
    const bar = (active: boolean, filter: StatusFilter | null) =>
      renderToStaticMarkup(
        createElement(StatusFilterBottomBar, {
          filter,
          onChange: () => {},
          magazines: { active, onPress: () => {} },
        })
      );
    const on = bar(true, null);
    expect(on).toContain('aria-label="Sets and magazines"');
    expect(pressedOf(on).map((b) => b.text)).toEqual(['All', 'Planned', 'Purchased', 'Magazines']);
    expect(
      pressedOf(on)
        .filter((b) => b.pressed)
        .map((b) => b.text)
    ).toEqual(['Magazines']);
    expect(on).toContain('bg-lego-red text-white border-black');
    expect(on.match(/<svg /g)).toHaveLength(4);
    expect(on.match(/\bflex-1\b/g)).toHaveLength(4);
    // in the sets list the filter is lit and Magazines is not
    const off = bar(false, 'planned');
    expect(
      pressedOf(off)
        .filter((b) => b.pressed)
        .map((b) => b.text)
    ).toEqual(['Planned']);
  });

  it('presses Magazines through its own callback, not the filter', () => {
    const calls: string[] = [];
    const tree = StatusFilterBottomBar({
      filter: null,
      onChange: (f) => calls.push(`filter:${f}`),
      magazines: { active: false, onPress: () => calls.push('magazines') },
    });
    const press = (word: string) =>
      buttonsOf(tree)
        .find((b) => textOf(b.props.children) === word)
        ?.props.onClick();
    press('Magazines');
    press('Planned');
    expect(calls).toEqual(['magazines', 'filter:planned']);
  });

  // LT.SCANNER.MAKE (the user: "it should only be available in the pwa of lego tracker, as a new menu in the bottom
  // bar called Scanner"): App hands the scanner prop only on a phone or a tablet (src/scannerWiring.test.ts).
  it('has no Scanner cell unless asked', () => {
    const html = renderToStaticMarkup(
      createElement(StatusFilterBottomBar, {
        filter: 'all',
        onChange: () => {},
        magazines: { active: false, onPress: () => {} },
      })
    );
    expect(html).not.toContain('Scanner');
    expect(html).not.toContain('data-tab-scanner');
  });

  it('adds Scanner as the fifth cell, after Magazines, lit only while its view shows', () => {
    const bar = (active: boolean, filter: StatusFilter | null) =>
      renderToStaticMarkup(
        createElement(StatusFilterBottomBar, {
          filter,
          onChange: () => {},
          magazines: { active: false, onPress: () => {} },
          scanner: { active, onPress: () => {} },
        })
      );
    const on = bar(true, null);
    expect(on).toContain('aria-label="Sets, magazines and scanner"');
    expect(pressedOf(on).map((b) => b.text)).toEqual([
      'All',
      'Planned',
      'Purchased',
      'Magazines',
      'Scanner',
    ]);
    expect(
      pressedOf(on)
        .filter((b) => b.pressed)
        .map((b) => b.text)
    ).toEqual(['Scanner']);
    expect(on).toContain('data-tab-scanner=""');
    expect(on.match(/<svg /g)).toHaveLength(5);
    expect(on.match(/\bflex-1\b/g)).toHaveLength(5);
    const off = bar(false, 'all');
    expect(
      pressedOf(off)
        .filter((b) => b.pressed)
        .map((b) => b.text)
    ).toEqual(['All']);
  });

  it('presses Scanner through its own callback', () => {
    const calls: string[] = [];
    const tree = StatusFilterBottomBar({
      filter: 'all',
      onChange: (f) => calls.push(`filter:${f}`),
      magazines: { active: false, onPress: () => calls.push('magazines') },
      scanner: { active: false, onPress: () => calls.push('scanner') },
    });
    buttonsOf(tree)
      .find((b) => textOf(b.props.children) === 'Scanner')
      ?.props.onClick();
    expect(calls).toEqual(['scanner']);
  });
});

describe('the toolbar switch (desktop layout and PC-sized Chrome app)', () => {
  it('is hidden below 768 px, where the bottom bar takes over, and shown above', () => {
    const html = renderToStaticMarkup(
      createElement(StatusFilterSwitch, { filter: 'all', onChange: () => {} })
    );
    expect(html).toMatch(/class="[^"]*\bmax-md:hidden\b/);
    // the segmented control as it was: the same three words, in the same order
    expect(pressedOf(html).map((b) => b.text)).toEqual(['All', 'Planned', 'Purchased']);
    expect(html).not.toMatch(/\bfixed\b/);
    // the PC layout never has the Scanner (LT.SCANNER.MAKE: PWA-only by the user's choice)
    expect(html).not.toContain('Scanner');
  });

  it('keeps the segmented control colours of the active choice', () => {
    const colour = (filter: StatusFilter) =>
      renderToStaticMarkup(createElement(StatusFilterSwitch, { filter, onChange: () => {} }));
    expect(colour('all')).toContain('bg-lego-blue text-white');
    expect(colour('planned')).toContain('bg-lego-yellow text-black');
    expect(colour('ordered')).toContain('bg-green-500 text-white');
  });
});

describe('switching the filter', () => {
  // Stands in for App's `useState<StatusFilter>('all')`: a press on either control writes it, and both
  // controls and the shown list read it back.
  const sets = [
    { id: 'a', status: 'planned' as const },
    { id: 'b', status: 'ordered' as const },
    { id: 'c', status: 'planned' as const },
    { id: 'd', status: 'ordered' as const },
    { id: 'e', status: 'ordered' as const },
  ];

  function harness() {
    let filter: StatusFilter = 'all';
    const onChange: Press = (next) => {
      filter = next;
    };
    const press = (
      control: typeof StatusFilterBottomBar | typeof StatusFilterSwitch,
      word: string
    ) => {
      const tree = control({ filter, onChange });
      const button = buttonsOf(tree).find((b) => textOf(b.props.children) === word);
      if (!button) throw new Error(`no ${word} button`);
      button.props.onClick();
    };
    return {
      press,
      get filter() {
        return filter;
      },
      shown: () => filterSetsByStatus(sets, filter).map((s) => s.id),
      active: (control: typeof StatusFilterBottomBar | typeof StatusFilterSwitch) =>
        pressedOf(
          renderToStaticMarkup(
            control === StatusFilterBottomBar
              ? createElement(StatusFilterBottomBar, { filter, onChange })
              : createElement(StatusFilterSwitch, { filter, onChange })
          )
        )
          .filter((b) => b.pressed)
          .map((b) => b.text),
    };
  }

  it('starts on All, which shows every set', () => {
    const h = harness();
    expect(h.filter).toBe('all');
    expect(h.active(StatusFilterBottomBar)).toEqual(['All']);
    expect(h.shown()).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('pressing Planned and Purchased on the bottom bar filters the list and moves the active cell', () => {
    const h = harness();
    h.press(StatusFilterBottomBar, 'Planned');
    expect(h.filter).toBe('planned');
    expect(h.active(StatusFilterBottomBar)).toEqual(['Planned']);
    expect(h.shown()).toEqual(['a', 'c']);

    h.press(StatusFilterBottomBar, 'Purchased');
    expect(h.filter).toBe('ordered');
    expect(h.active(StatusFilterBottomBar)).toEqual(['Purchased']);
    expect(h.shown()).toEqual(['b', 'd', 'e']);

    h.press(StatusFilterBottomBar, 'All');
    expect(h.filter).toBe('all');
    expect(h.active(StatusFilterBottomBar)).toEqual(['All']);
    expect(h.shown()).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('is one state: the toolbar switch and the bottom bar always show the same choice', () => {
    const h = harness();
    h.press(StatusFilterSwitch, 'Purchased');
    expect(h.active(StatusFilterBottomBar)).toEqual(['Purchased']);
    expect(h.active(StatusFilterSwitch)).toEqual(['Purchased']);
    h.press(StatusFilterBottomBar, 'Planned');
    expect(h.active(StatusFilterSwitch)).toEqual(['Planned']);
    expect(h.shown()).toEqual(['a', 'c']);
  });
});
