import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEMO_SETS } from './demoData';
import { DEFAULT_PRICE_SOURCES } from './types';
import { DEFAULT_DEAL_THRESHOLD, dealLists } from './lib/deals';

// LT.DEALS: the Deals view, the header button, the card's chip and green tile, and
// the bell. App and SetCard cannot be mounted here, so their sources are read (as
// themeWiring.test.ts and stripWiring.test.ts do).
const app = readFileSync(new URL('./App.tsx', import.meta.url), 'utf8');
const card = readFileSync(new URL('./components/SetCard.tsx', import.meta.url), 'utf8');
const view = readFileSync(new URL('./components/DealsView.tsx', import.meta.url), 'utf8');
const bell = readFileSync(new URL('./components/RetiringNotices.tsx', import.meta.url), 'utf8');

describe('the Deals view in App', () => {
  it('is a view of its own from a Deals button beside Magazines', () => {
    // LT.SCANNER.MAKE: the address's view goes through shownView (the Scanner is a phone's view only).
    expect(app).toMatch(
      /const \[routeView, setView\] = useViewRoute\(\);\s+const view = shownView\(routeView, onPhone\);/
    );
    expect(app).toMatch(
      /aria-label="Magazines"[\s\S]*?<\/button>[\s\S]*?onClick=\{showDeals \? closeDeals : openDeals\}/
    );
    expect(app).toContain('<DealsView');
  });

  it('takes its sets from the loaded ones, narrowed by the same theme choice', () => {
    expect(app).toMatch(/dealLists\(\s*filterSetsByTheme\(activeSets, themeChoice\)/);
    expect(app).toMatch(/onThemeChoice=\{setThemeFilter\}/);
  });

  it('orders by price alone: the device\'s "deal since" times no longer reach dealLists', () => {
    expect(app).not.toMatch(/dealLists\([^)]*dealWatch\.since/);
    expect(view).toMatch(/data-deals-grid className="grid grid-cols-1 md:grid-cols-2/);
    expect(view).not.toMatch(/columns-1|md:columns-2/);
  });

  it('gives every card the global percentage, and the Deals cards the chip', () => {
    // the list's cards, the Deals view's cards and the Settings view's stepper (LT.PHONE.SETTINGS.MAKE)
    expect(app.match(/dealThreshold=\{dealThreshold\}/g)?.length).toBe(3);
    expect(app).toMatch(/dealThreshold=\{dealThreshold\}\s*showDealChip/);
  });

  it('keeps the phone bar, lighting no cell, and a tap goes back to the sets', () => {
    expect(app).toMatch(/filter=\{view === 'sets' \? filter : null\}/);
    expect(app).toMatch(/onChange=\{view === 'sets' \? setFilter : chooseStatusFilter\}/);
  });

  it('watches deals only for a signed-in account with its sets loaded', () => {
    expect(app).toMatch(/!isDemoMode && !loading && !setsError \? uid : null/);
    expect(app).toMatch(/deals=\{dealBell\}/);
  });
});

describe('the card', () => {
  it("turns the tile green at the set's percentage, not a fixed 30%", () => {
    expect(card).not.toMatch(/priceDiff <= -30/);
    expect(card).toMatch(/meetsThreshold\(-priceDiff, setDealThreshold\)/);
  });

  it('shows the chip on planned sets only', () => {
    expect(card).toMatch(/set\.status === 'planned' && \(showDealChip \|\| ownDeal !== null\)/);
  });
});

describe('the view and the bell', () => {
  it('has the stepper, the left-out note and the near misses', () => {
    expect(view).toContain('label="global deal percentage"');
    expect(view).toContain('leftOutNote(lists)');
    expect(view).toContain('Close, not yet');
    expect(view).toContain('aria-label="Filter deals by theme"');
  });

  it('counts the unread deals on the bell', () => {
    expect(bell).toMatch(/unreadCount\(inbox\) \+ newMagazines \+ newDeals/);
  });
});

describe('Demo Mode', () => {
  it('has a few deals, one through its own percentage, and a purchased saving', () => {
    const lists = dealLists(DEMO_SETS, DEFAULT_PRICE_SOURCES, DEFAULT_DEAL_THRESHOLD);
    expect(lists.deals.length).toBeGreaterThanOrEqual(3);
    expect(lists.deals.some((d) => d.own)).toBe(true);
    expect(lists.near.length).toBeGreaterThan(0);
    expect(lists.savedTotalHuf).toBeGreaterThan(0);
  });

  it('lists its deals lowest price first, then ascending (LT.DEALS.PRICE-ORDER)', () => {
    const { deals } = dealLists(DEMO_SETS, DEFAULT_PRICE_SOURCES, DEFAULT_DEAL_THRESHOLD);
    const prices = deals.map((d) => d.priceHuf);
    expect(prices).toEqual([...prices].sort((a, b) => a - b));
    expect(new Set(prices).size).toBeGreaterThanOrEqual(3);
  });
});
