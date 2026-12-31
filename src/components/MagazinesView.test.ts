import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

// The Open in BrickBudget link needs BrickBudget's address, read when the module loads.
vi.hoisted(() => {
  vi.stubEnv('VITE_BRICKBUDGET_URL', 'https://budget.example');
});

import type { MagazinesState } from '../hooks/useMagazines';
import { DEMO_MAGAZINES } from '../demoData';
import { MagazinesView } from './MagazinesView';
import { RetiringBell } from './RetiringNotices';

const state = (extra: Partial<MagazinesState> = {}): MagazinesState => ({
  source: 'service',
  issues: DEMO_MAGAZINES.issues,
  unseen: [],
  readAt: '2026-12-12T03:10:00.000Z',
  covers: true,
  cloud: {
    state: 'off',
    account: null,
    error: null,
    connect: vi.fn(),
    disconnect: vi.fn(),
  },
  notices: 'granted',
  enableNotices: vi.fn(),
  markSeen: vi.fn(),
  reload: vi.fn(),
  ...extra,
});

// `phone` is the device (default in node: not a phone, so the PC's words).
const render = (s: MagazinesState, phone = false) =>
  renderToStaticMarkup(
    createElement(MagazinesView, {
      magazines: s,
      displayCurrency: 'HUF',
      exchangeRates: { EUR: 1, HUF: 395 },
      onBack: vi.fn(),
      phone,
    })
  );
const count = (html: string, re: RegExp) => (html.match(re) ?? []).length;

describe('MagazinesView (design D)', () => {
  it('puts one shelf per series and one spine per issue', () => {
    const html = render(state());
    expect(count(html, /data-shelf="/g)).toBe(6);
    expect(count(html, /data-spine="/g)).toBe(DEMO_MAGAZINES.issues.length);
    expect(html).toContain('LEGO Star Wars');
    expect(html).toContain('4 issues, 2 bought (3 copies), 2 wanted');
    expect(html).toContain(`${DEMO_MAGAZINES.issues.length} issues`);
  });

  it("colours the spines with BrickBudget's marks, read-only", () => {
    const html = render(state());
    const got = DEMO_MAGAZINES.issues.filter((i) => i.copies > 0).length;
    const want = DEMO_MAGAZINES.issues.filter((i) => i.wanted && i.copies === 0).length;
    expect(count(html, /data-state="got"/g)).toBe(got);
    expect(count(html, /data-state="want"/g)).toBe(want);
    expect(count(html, /data-state="none"/g)).toBe(DEMO_MAGAZINES.issues.length - got - want);
    expect(html).toContain('Wanted and bought are kept in BrickBudget.');
    // The only buttons are the spines and Back: nothing here changes a mark.
    expect(count(html, /<button/g)).toBe(DEMO_MAGAZINES.issues.length + 1);
    expect(html).not.toMatch(/Got it|Want<|One copy/);
  });

  it('marks a sold-out and a new issue on its spine, and explains the marks', () => {
    const html = render(state({ unseen: ['9100009'] }));
    expect(html).toMatch(/aria-label="LEGO Batman 44\/2026: [^"]*, sold out"/);
    expect(html).toMatch(/aria-label="LEGO DREAMZzz 9\/2026: [^"]*, new"/);
    expect(html).toContain('What the spines show');
    expect(html).toContain('Not wanted or bought');
  });

  it('opens with the first new issue selected, under its own shelf', () => {
    const html = render(state({ unseen: ['9100009'] }));
    expect(html).toContain('aria-label="LEGO DREAMZzz 9/2026, details"');
    expect(html).toMatch(/data-spine="9100009"[^>]*aria-pressed="true"/);
    // The detail panel follows the DREAMZzz shelf, before the Jurassic World one.
    expect(html.indexOf('data-magazine="9100009"')).toBeGreaterThan(
      html.indexOf('data-shelf="dreamzzz"')
    );
    expect(html.indexOf('data-magazine="9100009"')).toBeLessThan(
      html.indexOf('data-shelf="jurassic"')
    );
    expect(html).toContain('9/2026 - DREAMZzz');
    expect(html).toContain('Coming soon');
    expect(html).toContain('Not on BrickBudget&#x27;s lists');
    expect(html).toContain('2,366 HUF (€5.99)');
    expect(html).toContain('href="https://budget.example/?magazine=9100009"');
    expect(html).toContain('Open in BrickBudget');
  });

  it('shows no detail panel until a spine is selected', () => {
    const html = render(state());
    expect(html).not.toContain('data-magazine="');
    expect(html).not.toContain('aria-pressed="true"');
  });

  it("names when this PC's service read the list, not on the synced copy", () => {
    expect(render(state())).toContain('data-testid="magazines-read"');
    const cloud = render(
      state({
        source: 'cloud',
        covers: false,
        cloud: { ...state().cloud, state: 'connected', account: 'someone' },
      })
    );
    expect(cloud).not.toContain('data-testid="magazines-read"');
    expect(cloud).toContain('synced copy, someone.');
    expect(cloud).toContain('Disconnect');
  });

  it('offers the system notifications once, from a click, never in Demo Mode', () => {
    expect(render(state({ notices: 'default' }))).toContain('Tell me about new issues');
    expect(render(state({ notices: 'granted' }))).not.toContain('Tell me about new issues');
    expect(render(state({ source: 'demo', notices: 'default' }))).not.toContain(
      'Tell me about new issues'
    );
    expect(render(state({ notices: 'denied' }))).toContain('Notifications are blocked');
  });

  it('says why there is nothing to show', () => {
    expect(render(state({ source: 'none', issues: [] }))).toContain(
      'this device has no copy of them'
    );
    expect(render(state({ source: 'service', issues: [] }))).toContain(
      'has not read the magazines yet'
    );
    expect(render(state({ source: 'cloud', issues: [] }))).toContain(
      'BrickBudget&#x27;s synced copy has no magazines yet.'
    );
    expect(render(state({ source: 'checking', issues: [] }))).toContain(
      'Looking for the magazines'
    );
  });

  it("offers to connect BrickBudget's synced copy where no service answers", () => {
    const signedOut = render(
      state({ source: 'none', issues: [], cloud: { ...state().cloud, state: 'signed-out' } })
    );
    expect(signedOut).toContain('Connect BrickBudget');
    expect(signedOut).toContain('href="https://budget.example/?magazine=all"');
    const failed = render(
      state({
        source: 'none',
        issues: [],
        cloud: { ...state().cloud, state: 'signed-out', error: 'No connection.' },
      })
    );
    expect(failed).toContain('role="alert"');
    expect(failed).toContain('No connection.');
    expect(render(state({ source: 'none', issues: [] }))).not.toContain('Connect BrickBudget');
  });

  // LT.PHONE.MAGAZINES-EMPTY: the phone is told the real reason, and what to do.
  describe('on a phone with no magazines', () => {
    const none = (cloud: Partial<MagazinesState['cloud']>) =>
      state({ source: 'none', issues: [], cloud: { ...state().cloud, ...cloud } });

    it('says the build lacks the BrickBudget setting, and names it', () => {
      const html = render(none({ state: 'off' }), true);
      expect(html).toContain('built without BrickBudget&#x27;s connection details');
      expect(html).toMatch(
        /<code data-magazines-setting="">VITE_BRICKBUDGET_FIREBASE_CONFIG<\/code>/
      );
      expect(html).not.toContain('this device has no copy of them');
      expect(html).not.toContain('Connect BrickBudget');
      expect(html).toContain('data-magazines-empty="off"');
    });

    it('offers Connect BrickBudget when nobody is connected, with no PC wording', () => {
      const html = render(none({ state: 'signed-out' }), true);
      expect(html).toContain('The magazines are kept in BrickBudget.');
      expect(html).not.toContain('your PC');
      expect(html).toContain('Connect BrickBudget</button>');
      expect(html).not.toContain('data-magazines-setting');
      expect(render(none({ state: 'connecting' }), true)).toContain('Connecting...');
    });

    it('says a connected copy could not be read, with the account and a Disconnect', () => {
      const html = render(none({ state: 'connected', account: 'me@example.com' }), true);
      expect(html).toContain('connected, but its magazines could not be read');
      expect(html).toContain('Connected as me@example.com.');
      expect(html).toContain('Disconnect');
      expect(html).not.toContain('Connect BrickBudget</button>');
    });

    it('asks to check the account when the synced copy is empty, and offers Disconnect', () => {
      const html = render(
        state({
          source: 'cloud',
          issues: [],
          cloud: { ...state().cloud, state: 'connected', account: 'me@example.com' },
        }),
        true
      );
      expect(html).toContain('Google account BrickBudget uses');
      expect(html).toContain('Connected as me@example.com.');
      expect(html).toContain('Disconnect');
    });

    it('leaves a PC with its own words', () => {
      expect(render(none({ state: 'off' }))).toContain('this device has no copy of them');
      expect(render(none({ state: 'off' }))).not.toContain('data-magazines-setting');
      expect(render(none({ state: 'signed-out' }))).toContain(
        'The magazines are read on your PC. Connect BrickBudget'
      );
    });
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
});
