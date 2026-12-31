import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { LOOKS } from '../lib/looks';
import { DEFAULT_PRICE_SOURCES, SUPPORTED_CURRENCIES } from '../types';
import { SettingsView, SETTINGS_SECTIONS } from './SettingsView';
import { MAX_PRICE_SOURCES } from './PriceSourcesEditor';

// LT.PHONE.SETTINGS.MAKE (the user's pick A): the Settings view holds what the header and two dialogs used to. The
// component is rendered to markup (its hooks do nothing on the server), so the cards, their ids and the copy are
// checked as the page shows them.
type Props = Parameters<typeof SettingsView>[0];

function props(over: Partial<Props> = {}): Props {
  return {
    onBack: () => {},
    isDemoMode: false,
    signedIn: true,
    source: 'firestore',
    projectId: 'lego-proj',
    problem: null,
    switched: false,
    online: true,
    sets: [{ lastPricesRefreshTime: Date.UTC(2026, 11, 30, 4) }, {}],
    canChoose: true,
    preference: 'auto',
    onPreference: () => {},
    displayCurrency: 'HUF',
    onDisplayCurrency: () => {},
    dealThreshold: 25,
    onDealThreshold: () => {},
    dealThresholdError: null,
    looks: LOOKS,
    look: 'classic',
    onLook: () => {},
    priceSources: DEFAULT_PRICE_SOURCES,
    savePriceSources: () => {},
    priceSourcesError: null,
    localReader: null,
    teachSamples: [],
    displayName: 'Zoltan Example',
    onSignOut: () => {},
    onExitDemo: () => {},
    ...over,
  };
}

const html = (over: Partial<Props> = {}) =>
  renderToStaticMarkup(createElement(SettingsView, props(over)));

describe('the Settings view', () => {
  it('is a labelled section with a way back to the sets and a chip for each card', () => {
    const out = html();
    expect(out).toContain('aria-label="Settings"');
    expect(out).toContain('Sets</button>');
    for (const s of SETTINGS_SECTIONS) {
      expect(out).toContain(`id="${s.id}"`);
      expect(out).toContain(`>${s.label}</button>`);
    }
    expect(SETTINGS_SECTIONS.map((s) => s.id)).toEqual([
      'settings-data',
      'settings-currency',
      'settings-deals',
      'settings-looks',
      'settings-sources',
      'settings-account',
    ]);
  });

  it('holds the data source select with the old storage dialog facts under it', () => {
    const out = html();
    expect(out).toContain('id="data-source"');
    expect(out).toContain('<option value="desktop">Desktop copy</option>');
    expect(out).toContain('data-storage-facts=""');
    for (const row of ['Sets', 'Prices refreshed', 'Connection', 'Firebase project', 'Version']) {
      expect(out).toContain(`>${row}</dt>`);
    }
    expect(out).toContain('lego-proj');
    expect(out).toContain('>online</dd>');
  });

  it('shows the data select only where the website can choose, and never in Demo Mode', () => {
    expect(html({ canChoose: false })).not.toContain('id="data-source"');
    expect(html({ isDemoMode: true })).not.toContain('id="data-source"');
    expect(html({ isDemoMode: true })).toContain('Demo Mode shows made-up sample sets');
  });

  it('says when Firestore failed and Auto moved to the desktop copy', () => {
    const out = html({ source: 'drive', switched: true, problem: 'Firebase is not reachable' });
    expect(out).toContain('through your Google Drive');
    expect(out).toContain('Firebase failed, so Auto moved');
    expect(out).toContain('role="alert"');
    expect(out).toContain('Firebase is not reachable');
  });

  it('holds the display currency select with every supported currency', () => {
    const out = html({ displayCurrency: 'EUR' });
    expect(out).toContain('id="display-currency"');
    for (const c of SUPPORTED_CURRENCIES) expect(out).toContain(`<option value="${c}"`);
    expect(out).toMatch(/<option value="EUR" selected/);
  });

  it('holds the deal percentage stepper on the one shared number, and says a refused save', () => {
    const out = html({ dealThreshold: 25, dealThresholdError: 'The save was refused' });
    expect(out).toContain('<b>25%</b>');
    expect(out).toContain('global deal percentage');
    expect(out).toContain('The Deals view keeps its own stepper');
    expect(out).toContain('The save was refused');
  });

  it('holds the Looks as one button each, the current one pressed', () => {
    const out = html({ look: 'batman' });
    expect(out).toContain('role="group" aria-label="Looks"');
    for (const l of LOOKS) expect(out).toContain(`data-look="${l.id}"`);
    expect(
      out.match(
        /data-look="[^"]+"[^>]*aria-pressed="true"|aria-pressed="true"[^>]*data-look="[^"]+"/g
      )
    ).toHaveLength(1);
    expect(out).toMatch(/data-look="batman"[^>]*aria-pressed="true"/);
  });

  it('holds every price source card, moved as it was, with the count of its cap', () => {
    const out = html();
    expect(MAX_PRICE_SOURCES).toBe(15);
    expect(out).toContain(`>${DEFAULT_PRICE_SOURCES.length} of 15</span>`);
    expect(out).toContain('data-price-sources=""');
    for (const s of DEFAULT_PRICE_SOURCES) expect(out).toContain(`data-source-card="${s.id}"`);
    expect(out).toContain('Add Price Source');
    expect(out).toContain('Reset Defaults');
    // a phone's own wording until a local service reads the shops
    expect(out).toContain('Gemini will scrape these URLs.');
    expect(html({ localReader: 'service' })).toContain(
      'The local service on this PC reads these pages'
    );
  });

  it('locks the source cards and hides Add in Demo Mode', () => {
    const out = html({ isDemoMode: true });
    expect(out).not.toContain('Add Price Source');
    expect(out).toContain('disabled=""');
  });

  it('has Sign out in the Account card, and Exit Demo instead in Demo Mode', () => {
    const real = html();
    expect(real).toContain('Zoltan Example');
    expect(real).toContain('Sign out');
    expect(real).not.toContain('Exit Demo');
    const demo = html({ isDemoMode: true });
    expect(demo).toContain('Exit Demo');
    expect(demo).not.toContain('Sign out');
  });

  it('sends each press to its own handler: back, a look, sign out, exit demo', () => {
    const calls: string[] = [];
    const press = (over: Partial<Props>, word: string | RegExp) => {
      const tree = SettingsView(props(over));
      const button = buttonsOf(tree).find((b) => {
        const text = textOf(b.props.children).trim();
        return typeof word === 'string' ? text === word : word.test(text);
      });
      if (!button) throw new Error(`no ${String(word)} button`);
      button.props.onClick();
    };
    const handlers = {
      onBack: () => calls.push('back'),
      onLook: (id: string) => calls.push(`look:${id}`),
      onSignOut: () => calls.push('out'),
      onExitDemo: () => calls.push('demo'),
    };
    press(handlers, 'Sets');
    press(handlers, 'Ninjago');
    press(handlers, /Sign out/);
    press({ ...handlers, isDemoMode: true }, /Exit Demo/);
    expect(calls).toEqual(['back', 'look:ninjago', 'out', 'demo']);
  });
});

type ButtonEl = ReactElement<{ onClick: () => void; children?: ReactNode }>;

/** The buttons in a component's element tree (SettingsView itself has no hooks, so it can be called). */
function buttonsOf(node: ReactNode): ButtonEl[] {
  const found: ButtonEl[] = [];
  const walk = (n: ReactNode) => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (!isValidElement<{ children?: ReactNode }>(n)) return;
    if (n.type === 'button') found.push(n as ButtonEl);
    walk(n.props.children);
  };
  walk(node);
  return found;
}

function textOf(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (isValidElement<{ children?: ReactNode }>(node)) return textOf(node.props.children);
  return '';
}
