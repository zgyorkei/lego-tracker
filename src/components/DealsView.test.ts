import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { LegoSet, PriceSource } from '../types';
import { ALL_THEMES, themeSelectOptions } from '../../lib/themes';
import { dealLists } from '../lib/deals';
import { DealsView } from './DealsView';

// LT.DEALS.PRICE-ORDER: the Deals view draws its cards lowest price first, in a grid that reads row
// by row, left to right (not in CSS columns, which would read down the left column and then jump).
// A browser check of the same thing at phone and PC sizes is scripts/deals-check.cjs (not in CI).

const NOW = Date.parse('2026-12-25T10:00:00Z');

const sources: PriceSource[] = [
  {
    id: 'arukereso',
    name: 'Arukereso',
    urlTemplate: 'https://c.test/{setNumber}',
    currency: 'HUF',
    color: '#222',
  },
];

const planned = (id: string, priceHuf: number): LegoSet => ({
  id,
  userId: 'owner-uid',
  setNumber: id.toUpperCase(),
  name: `Set ${id}`,
  status: 'planned',
  priority: 'medium',
  legoPriceHuf: 100000,
  productImage: '',
  legoUrl: '',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-02T00:00:00Z',
  marketPrices: { arukereso: { price: priceHuf, priceHuf } },
});

// Arrival order is neither ascending nor descending.
const SETS = [
  planned('d', 75000),
  planned('a', 60000),
  planned('e', 80000),
  planned('b', 66000),
  planned('c', 72000),
];

const render = (sets: LegoSet[]) => {
  const lists = dealLists(sets, sources, 20, NOW);
  return renderToStaticMarkup(
    createElement(DealsView, {
      lists,
      threshold: 20,
      onThreshold: () => {},
      thresholdError: null,
      themeChoice: ALL_THEMES,
      onThemeChoice: () => {},
      themeOptions: themeSelectOptions(sets, ALL_THEMES),
      loading: false,
      readOnly: false,
      priceSources: sources,
      onUpdate: async () => {},
      formatPrice: (huf: number) => `${huf} Ft`,
      // The card itself is the page's own (SetCard); a stub is enough for the order.
      renderSet: (set: LegoSet): ReactNode =>
        createElement('article', { 'data-card': set.id }, set.name),
      onBack: () => {},
    })
  );
};

const order = (html: string, attr: string) =>
  [...html.matchAll(new RegExp(`${attr}="([^"]+)"`, 'g'))].map((m) => m[1]);

describe('the Deals view order (LT.DEALS.PRICE-ORDER)', () => {
  const html = render(SETS);

  it('draws the cards lowest price first, then ascending', () => {
    expect(order(html, 'data-deal-set')).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(order(html, 'data-card')).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('draws one card per deal, each once', () => {
    expect(html.match(/data-deal-set=/g)).toHaveLength(5);
    expect(html.match(/class="deal-flag"/g)).toHaveLength(5);
  });

  it('puts the cards in a grid that reads row by row: one column on a phone, two from 768 px', () => {
    const grid = html.match(/<div\b[^>]*\bdata-deals-grid\b[^>]*>/);
    expect(grid).not.toBeNull();
    const classes = (grid![0].match(/\bclass="([^"]*)"/)?.[1] ?? '').split(/\s+/);
    expect(classes).toEqual(expect.arrayContaining(['grid', 'grid-cols-1', 'md:grid-cols-2']));
    // CSS columns fill the left column first: the order would read down, then jump.
    expect(html).not.toMatch(/\bcolumns-\d|md:columns-/);
    expect(html).not.toContain('break-inside-avoid');
    // Every card is a direct child of the grid, so the DOM order is the reading order.
    const gridHtml = html.slice(html.indexOf('data-deals-grid'));
    expect(gridHtml.indexOf('data-deal-set="a"')).toBeLessThan(
      gridHtml.indexOf('data-deal-set="b"')
    );
  });

  it('keeps the order when the sets arrive the other way round', () => {
    expect(order(render([...SETS].reverse()), 'data-deal-set')).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('shows the empty note, not a grid, when nothing is a deal', () => {
    const none = render([planned('x', 99000)]);
    expect(none).toContain('No deals yet');
    expect(none).not.toContain('data-deals-grid');
  });
});
