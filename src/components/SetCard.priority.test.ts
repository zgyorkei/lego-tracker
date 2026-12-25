import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DEMO_SETS } from '../demoData';
import type { LegoSet, Priority } from '../types';
import { SetCard } from './SetCard';

// LT.PRIORITY-EDIT: the badge on the card's picture is the way to change a set's priority.
const planned = DEMO_SETS.find((s) => s.status === 'planned') as LegoSet;

const render = (set: LegoSet, readOnly: boolean) =>
  renderToStaticMarkup(
    createElement(SetCard, {
      set,
      readOnly,
      onUpdate: async () => {},
      onDelete: () => {},
      getPriceHistory: async () => [],
      onAddPriceHistory: async () => {},
      displayCurrency: 'HUF',
      exchangeRates: null,
    })
  );

describe("a card's priority badge", () => {
  it.each(['low', 'medium', 'high'] as Priority[])(
    'is a button that opens the picker for a %s set, with the badge colour and word',
    (priority) => {
      const html = render({ ...planned, priority }, false);
      const badge = html.match(
        /<button[^>]*aria-label="Priority [a-z ]+, change"[^>]*>.*?<\/button>/
      );
      expect(badge).not.toBeNull();
      expect(badge![0]).toContain(`aria-label="Priority ${priority}, change"`);
      expect(badge![0]).toContain('title="Change priority"');
      expect(badge![0]).toContain('aria-haspopup="dialog"');
      expect(badge![0]).toMatch(new RegExp(`>${priority}<`));
      expect(badge![0]).toContain(
        { high: 'bg-red-500', medium: 'bg-orange-400', low: 'bg-gray-400' }[priority]
      );
    }
  );

  it('is a plain label in Demo Mode (read only), as before', () => {
    const html = render({ ...planned, priority: 'high' }, true);
    expect(html).not.toContain('Change priority');
    expect(html).toMatch(/<span[^>]*bg-red-500[^>]*>high<\/span>/);
  });

  it('shows its picker only after the badge is pressed, never on first render', () => {
    expect(render({ ...planned, priority: 'low' }, false)).not.toContain('role="dialog"');
  });
});
