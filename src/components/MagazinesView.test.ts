import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { MagazinesState } from '../hooks/useMagazines';
import { DEMO_MAGAZINES } from '../demoData';
import { MagazinesView } from './MagazinesView';
import { magazineNames } from '../lib/magazines';
import { RetiringBell } from './RetiringNotices';

const state = (extra: Partial<MagazinesState> = {}): MagazinesState => ({
  source: 'service',
  issues: DEMO_MAGAZINES.issues,
  unseen: [],
  readAt: '2026-12-12T03:10:00.000Z',
  markSeen: vi.fn(),
  reload: vi.fn(),
  ...extra,
});

const render = (s: MagazinesState) =>
  renderToStaticMarkup(
    createElement(MagazinesView, {
      magazines: s,
      displayCurrency: 'HUF',
      exchangeRates: { EUR: 1, HUF: 395 },
    })
  );
const count = (html: string, re: RegExp) => (html.match(re) ?? []).length;

describe('MagazinesView', () => {
  it("shows BrickBudget's marks read-only, with no control to change them", () => {
    const html = render(state());
    expect(html).toContain('6 issues, read');
    expect(count(html, /<article/g)).toBe(6);
    expect(html).toContain('Wanted and bought are kept in BrickBudget.');
    expect(count(html, /Wanted<\/span>/g)).toBe(1);
    expect(html).toContain('Bought x2');
    // nothing on a card is a button: the only buttons are the chips and Check again
    const buttons = count(html, /<button/g);
    const chips = count(html, /aria-pressed=/g);
    expect(buttons).toBe(chips + 1);
    expect(html).not.toMatch(/Got it|Want<|One copy/);
  });

  it('counts the wanted and bought issues', () => {
    const html = render(state());
    expect(html).toMatch(/Wanted<\/p><p[^>]*>1/);
    expect(html).toContain('1 issue');
    expect(html).toContain('2 copies, booked in BrickBudget');
    expect(html).toContain('All 6');
    expect(html).toContain('Bought 1');
  });

  it('says why there is nothing to show', () => {
    expect(render(state({ source: 'none', issues: [] }))).toContain(
      'this device has no copy of them'
    );
    expect(render(state({ source: 'service', issues: [] }))).toContain(
      'has not read the magazines yet'
    );
    expect(render(state({ source: 'checking', issues: [] }))).toContain(
      'Looking for the magazines'
    );
  });

  it('marks the status of an issue', () => {
    const html = render(state());
    expect(html).toContain('Coming soon');
    expect(html).toContain('Sold out');
  });

  it('the new issues it showed keep their mark and chip', () => {
    const html = render(state({ unseen: ['9100047'] }));
    expect(html).toContain('New 1');
    expect(count(html, />New</g)).toBe(1);
  });

  it('draws no cover without this PC service', () => {
    expect(render(state({ source: 'demo' }))).not.toContain('127.0.0.1');
  });
});

describe('the bell', () => {
  it('counts the new magazines with the retiring notices', () => {
    const html = renderToStaticMarkup(
      createElement(RetiringBell, {
        inbox: [],
        onReadAll: vi.fn(),
        onReadOne: vi.fn(),
        magazines: {
          names: ['LEGO Batman 47/2026', 'LEGO DREAMZzz 9/2026'],
          onOpen: vi.fn(),
          onRead: vi.fn(),
        },
      })
    );
    expect(html).toContain('Notifications, 2 unread');
  });

  it('names a few new magazines', () => {
    expect(magazineNames(['A'])).toBe('A');
    expect(magazineNames(['A', 'B'])).toBe('A and B');
    expect(magazineNames(['A', 'B', 'C', 'D'])).toBe('A, B and 2 more');
  });
});
