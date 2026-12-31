import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { RefreshServiceState } from '../hooks/useRefreshService';
import {
  stripRunLine,
  type ServiceLastRun,
  type ServiceRefreshStatus,
  type StripPageRefresh,
} from '../lib/localService';
import { ServiceRefreshPanel } from './ServiceRefreshPanel';

// A name that must never reach the page, wherever the service data carries it.
const MACHINE = 'DESKTOP-4K7QX2L';

// The disabled attribute itself, not the `disabled:` utility classes every button carries.
const BUTTON_DISABLED = /<button[^>]*\sdisabled=""/;

const lastRun: ServiceLastRun = {
  kind: 'daily',
  startedAt: '2026-12-07T03:00:00.000Z',
  finishedAt: '2026-12-07T03:04:00.000Z',
  outcome: 'done',
  machine: MACHINE,
  sets: 64,
  priced: 60,
};

const status = (extra: Partial<ServiceRefreshStatus> = {}): ServiceRefreshStatus => ({
  machine: MACHINE,
  dailyAt: '04:00',
  account: null,
  running: null,
  lastRun: null,
  ...extra,
});

const service = (extra: Partial<RefreshServiceState>): RefreshServiceState => ({
  view: { kind: 'here' },
  status: status(),
  error: null,
  starting: false,
  refreshNow: async () => {},
  refreshThisAccount: async () => {},
  ...extra,
});

const render = (state: Partial<RefreshServiceState>, pageRefresh?: StripPageRefresh) =>
  renderToStaticMarkup(
    createElement(ServiceRefreshPanel, { service: service(state), uid: 'u1', pageRefresh })
  );

const pageRefresh = (extra: Partial<StripPageRefresh> = {}): StripPageRefresh => ({
  busy: false,
  last: null,
  run: () => {},
  ...extra,
});

/** The Refresh now button's props, found by walking the panel's element tree (no DOM here). */
function refreshButton(
  state: Partial<RefreshServiceState>,
  page?: StripPageRefresh
): { onClick: () => void; disabled: boolean } {
  const root = ServiceRefreshPanel({ service: service(state), uid: 'u1', pageRefresh: page });
  const found: ReactElement<{ onClick?: () => void; disabled?: boolean; children?: ReactNode }>[] =
    [];
  const walk = (node: ReactNode): void => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!isValidElement(node)) return;
    const el = node as ReactElement<{
      onClick?: () => void;
      disabled?: boolean;
      children?: ReactNode;
    }>;
    if (el.type === 'button' && el.props.onClick) found.push(el);
    walk(el.props.children);
  };
  walk(root);
  const first = found[0];
  return { onClick: first.props.onClick as () => void, disabled: first.props.disabled === true };
}

describe('the Refresh panel', () => {
  it('shows progress while a run is under way, without the machine', () => {
    const html = render({
      status: status({ running: { kind: 'manual', done: 12, total: 64 }, lastRun }),
    });
    expect(html).toContain('Refreshing prices: 12 of 64');
    expect(html).not.toContain(MACHINE);
    expect(html).toContain('Refresh now');
    // A run under way cannot be started again.
    expect(html).toMatch(BUTTON_DISABLED);
  });

  it('shows when the last run finished and how it went, without the machine', () => {
    const done = render({ status: status({ lastRun }) });
    expect(done).toContain('Daily refresh');
    expect(done).toContain('60 of 64 sets');
    expect(done).not.toContain(MACHINE);
    expect(done).not.toMatch(BUTTON_DISABLED);

    const failed = render({
      status: status({ lastRun: { ...lastRun, outcome: 'failed', note: 'no browser' } }),
      error: 'Refresh failed: the service answered 500',
    });
    expect(failed).toContain('Daily refresh failed');
    expect(failed).toContain('no browser');
    expect(failed).toContain('Refresh failed: the service answered 500');
    expect(failed).not.toContain(MACHINE);
  });

  it('says so when the service has not refreshed yet, and still offers Refresh now', () => {
    const html = render({ status: status() });
    expect(html).toContain('No refresh by the local service yet');
    expect(html).toContain('Refresh now');
  });

  it('does not name the PC that holds the lease when the refresh runs elsewhere', () => {
    const html = render({
      view: { kind: 'standby', state: null },
      // A view built by an older page could still carry a holder: it is never printed.
      status: null,
    });
    expect(html).toContain('the PC that holds Brick Tracker&#x27;s lease runs it');
    expect(html).not.toContain('<button');
    expect(html).not.toContain(MACHINE);
  });

  it('renders nothing until the service has been checked, and when none runs', () => {
    expect(render({ view: null })).toBe('');
    const absent = render({ view: { kind: 'absent' }, status: null });
    expect(absent).toContain('not running on this PC');
    expect(absent).not.toContain('<button');
  });

  it('says plainly that the quota is used up, with when it is back and what runs then', () => {
    const out = {
      until: '2026-12-08T08:02:00.000Z',
      text: 'Firebase quota used up, resumes about 09:02',
    };
    const plain = render({ status: status({ quota: out, lastRun }) });
    expect(plain).toContain('Firebase quota used up, resumes about 09:02.');
    expect(plain).not.toContain('runs once then');
    // Refresh now would only be refused: the button waits too.
    expect(plain).toMatch(BUTTON_DISABLED);
    expect(plain).not.toContain(MACHINE);

    const missed = render({
      status: status({ quota: out, missedDaily: { day: '2026-12-08', until: out.until } }),
    });
    expect(missed).toContain(
      'Firebase quota used up, resumes about 09:02. Today&#x27;s refresh runs once then.'
    );
  });

  it('shows no quota line, and keeps the button, when the quota is fine or the service is older', () => {
    for (const s of [status({ quota: null }), status()]) {
      const html = render({ status: s });
      expect(html).not.toContain('quota');
      expect(html).not.toMatch(BUTTON_DISABLED);
    }
  });

  it('keeps Refresh now enabled while the quota is out when the page can run the refresh itself', () => {
    const out = {
      until: '2026-12-08T08:02:00.000Z',
      text: 'Firebase quota used up, resumes about 09:02',
    };
    const html = render({ status: status({ quota: out, lastRun }) }, pageRefresh());
    // The quota is still said plainly, and the button works: the page reads nothing from Firestore.
    expect(html).toContain('Firebase quota used up, resumes about 09:02.');
    expect(html).not.toMatch(BUTTON_DISABLED);
    expect(html).toContain('saved on this device');
  });
});

describe('the strip on a phone (LT.PHONE.SERVICE-LINE-HIDE)', () => {
  const renderOn = (phone: boolean, state: Partial<RefreshServiceState>) =>
    renderToStaticMarkup(
      createElement(ServiceRefreshPanel, { service: service(state), uid: 'u1', phone })
    );

  it('shows nothing on a phone or a tablet, whichever way the service answered', () => {
    for (const view of [
      { kind: 'absent' },
      { kind: 'standby', state: null },
      { kind: 'standby', state: 'failed' },
      { kind: 'here' },
    ] as const) {
      expect(renderOn(true, { view, status: null })).toBe('');
    }
  });

  it('keeps the line on a PC, in a window of any width (the device decides, not the width)', () => {
    const absent = renderOn(false, { view: { kind: 'absent' }, status: null });
    expect(absent).toContain('The local service is not running on this PC');
    expect(absent).toContain('role="status"');
    // The panel itself has no width rule: no responsive class hides it.
    expect(absent).not.toMatch(/class="(?:[^"]*\s)?(?:hidden|max-[a-z]+:|[a-z]+:hidden)/);
    expect(renderOn(false, { status: status({ lastRun }) })).toContain('Refresh now');
  });

  it('takes the device from the browser when it is not told: a node run is a PC', () => {
    expect(render({ view: { kind: 'absent' }, status: null })).toContain('not running on this PC');
  });
});

describe('Refresh now takes the same path as Update All (LT.REFRESH-STRIP.429)', () => {
  it('runs the page path, not the service, when the page has planned sets', () => {
    const refreshNow = vi.fn(async () => {});
    const run = vi.fn();
    const button = refreshButton({ refreshNow }, pageRefresh({ run }));
    expect(button.disabled).toBe(false);
    button.onClick();
    expect(run).toHaveBeenCalledTimes(1);
    expect(refreshNow).not.toHaveBeenCalled();
  });

  it('asks the service only when the page has no planned sets, and then waits for the quota', () => {
    const refreshNow = vi.fn(async () => {});
    const button = refreshButton({ refreshNow });
    expect(button.disabled).toBe(false);
    button.onClick();
    expect(refreshNow).toHaveBeenCalledTimes(1);

    const out = {
      until: '2026-12-08T08:02:00.000Z',
      text: 'Firebase quota used up, resumes about 09:02',
    };
    expect(refreshButton({ status: status({ quota: out }) }).disabled).toBe(true);
  });

  it('shows the page run under way, disables the button, and never names the machine', () => {
    const html = render({ status: status({ lastRun }) }, pageRefresh({ busy: true }));
    expect(html).toContain('Refreshing prices in this window');
    expect(html).toMatch(BUTTON_DISABLED);
    expect(html).not.toContain(MACHINE);
    expect(refreshButton({}, pageRefresh({ busy: true })).disabled).toBe(true);
  });

  it('reports the newer of the page run and the service run', () => {
    const failed: ServiceLastRun = {
      ...lastRun,
      kind: 'manual',
      outcome: 'failed',
      note: 'Firestore refused the query (429)',
      finishedAt: '2026-12-24T03:25:00.000Z',
    };
    // The strip used to keep showing this failure after Update All had worked.
    const later = { finishedAt: '2026-12-24T07:00:00.000Z', sets: 41 };
    expect(stripRunLine(later, failed)).toContain('41 sets');
    expect(stripRunLine(later, failed)).not.toContain('429');
    const earlier = { finishedAt: '2026-12-24T03:00:00.000Z', sets: 41 };
    expect(stripRunLine(earlier, failed)).toContain('Firestore refused the query (429)');
    expect(stripRunLine(null, null)).toBe('No refresh by the local service yet');
    expect(stripRunLine(later, null)).toContain('41 sets');
  });
});
