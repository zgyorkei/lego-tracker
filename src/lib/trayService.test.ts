import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { startTrayService, TRAY_ACTIONS, TRAY_APP_NAME, TRAY_MENU } from './trayService';
import { readQuickAction } from './quickAction';

const BASE = 'http://127.0.0.1:47380';

interface Call {
  url: string;
  method: string;
  body?: string;
}

/**
 * A fake local service: /health answers, the event stream stays open until aborted (or the service drops it), a POST
 * is recorded and answered with `postStatus`.
 */
function fakeService(): {
  fetch: typeof fetch;
  calls: Call[];
  streams: () => number;
  aborted: () => number;
  emit: (text: string) => void;
  drop: () => void;
  postStatus: { value: number };
} {
  const calls: Call[] = [];
  let open = 0;
  let abortedCount = 0;
  const controllers = new Set<ReadableStreamDefaultController<Uint8Array>>();
  const postStatus = { value: 200 };
  const fake = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    calls.push({
      url,
      method: init?.method ?? 'GET',
      body: typeof init?.body === 'string' ? init.body : undefined,
    });
    if (url === `${BASE}/health`) return Promise.resolve(new Response('{}', { status: 200 }));
    if (url === `${BASE}/tray/${TRAY_APP_NAME}/events`) {
      open += 1;
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controllers.add(controller);
          init?.signal?.addEventListener('abort', () => {
            abortedCount += 1;
            controllers.delete(controller);
            try {
              controller.close();
            } catch {
              /* already closed */
            }
          });
        },
      });
      return Promise.resolve(
        new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })
      );
    }
    if (url === `${BASE}/tray/${TRAY_APP_NAME}` && init?.method === 'POST') {
      return Promise.resolve(new Response('{}', { status: postStatus.value }));
    }
    return Promise.resolve(new Response('', { status: 404 }));
  };
  const emit = (text: string) => {
    for (const c of controllers) c.enqueue(new TextEncoder().encode(text));
  };
  const drop = () => {
    for (const c of controllers) c.close();
    controllers.clear();
  };
  return {
    fetch: fake as typeof fetch,
    calls,
    streams: () => open,
    aborted: () => abortedCount,
    emit,
    drop,
    postStatus,
  };
}

async function until(done: () => boolean, ms = 2000): Promise<void> {
  const end = Date.now() + ms;
  while (!done()) {
    if (Date.now() > end) throw new Error('timed out waiting');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

const posts = (calls: Call[]): Record<string, unknown>[] =>
  calls.filter((c) => c.method === 'POST').map((c) => JSON.parse(c.body ?? '{}'));
/** What pwa-kit's connectService sent (the count and the actions). */
const reports = (calls: Call[]) => posts(calls).filter((p) => 'count' in p);
/** What the page sent itself (the menu and the tooltip's line). */
const extras = (calls: Call[]) => posts(calls).filter((p) => 'menu' in p);

describe('trayService', () => {
  it('names the app the way the service knows it', () => {
    expect(TRAY_APP_NAME).toMatch(/^[a-z0-9][a-z0-9-]{0,47}$/);
  });

  it('names the app by the key of desktop-kit.app.json\'s "app" field, so the two cannot drift', () => {
    const profile = JSON.parse(
      readFileSync(fileURLToPath(new URL('../../desktop-kit.app.json', import.meta.url)), 'utf8')
    ) as { app: string };
    expect(TRAY_APP_NAME).toBe(profile.app);
  });

  it("offers the desktop app's tray: Open, Refresh prices now, Settings..., Start with Windows, Quit", () => {
    expect(TRAY_ACTIONS.map((a) => a.title)).toEqual(['Refresh prices now', 'Settings...']);
    expect(TRAY_MENU).toEqual([
      'open',
      'action:refresh-prices',
      'action:settings',
      '-',
      'autostart',
      '-',
      'quit',
    ]);
    // each action opens a page the app reads as a quick action
    expect(readQuickAction(new URL(TRAY_ACTIONS[0].url, 'https://x.test').search)).toMatchObject({
      filter: 'planned',
      refreshPrices: true,
    });
    expect(readQuickAction(new URL(TRAY_ACTIONS[1].url, 'https://x.test').search)).toMatchObject({
      settings: true,
    });
  });

  it('connects once: one health probe, one event stream, and its first report carries the count and the actions', async () => {
    const svc = fakeService();
    const link = startTrayService(2, { fetch: svc.fetch, retryMs: 10, checkMs: 5 });
    await until(() => reports(svc.calls).length >= 1);
    expect(svc.calls.filter((c) => c.url === `${BASE}/health`)).toHaveLength(1);
    expect(svc.streams()).toBe(1);
    expect(reports(svc.calls)[0]).toEqual({ count: 2, actions: TRAY_ACTIONS });
    link.stop();
  });

  it('sends the menu and the line once connected, and the line again only when it changes', async () => {
    const svc = fakeService();
    const link = startTrayService(0, {
      fetch: svc.fetch,
      retryMs: 10,
      checkMs: 5,
      status: '57 sets in Firebase, prices 1 Dec, 04:02',
    });
    await until(() => extras(svc.calls).length >= 1);
    expect(extras(svc.calls)[0]).toEqual({
      status: '57 sets in Firebase, prices 1 Dec, 04:02',
      menu: TRAY_MENU,
    });
    // it went to the app's own route, on this PC
    expect(
      svc.calls
        .filter((c) => c.method === 'POST')
        .every((c) => c.url === `${BASE}/tray/${TRAY_APP_NAME}`)
    ).toBe(true);
    link.setStatus('57 sets in Firebase, prices 1 Dec, 04:02');
    link.setStatus('offline, 57 sets, prices 1 Dec, 04:02');
    await until(() => extras(svc.calls).length >= 2);
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(extras(svc.calls).map((p) => p.status)).toEqual([
      '57 sets in Firebase, prices 1 Dec, 04:02',
      'offline, 57 sets, prices 1 Dec, 04:02',
    ]);
    link.stop();
  });

  it('sends nothing of its own before the service answers, and again on each new connection', async () => {
    const svc = fakeService();
    const link = startTrayService(0, { fetch: svc.fetch, retryMs: 40, checkMs: 5, status: 'a' });
    await until(() => extras(svc.calls).length >= 1);
    // the event stream before the menu: the service knows the page first
    const firstExtra = svc.calls.findIndex((c) => c.method === 'POST' && c.body?.includes('menu'));
    const stream = svc.calls.findIndex((c) => c.url.endsWith('/events'));
    expect(stream).toBeLessThan(firstExtra);
    svc.drop();
    await until(() => svc.streams() >= 2);
    await until(() => extras(svc.calls).length >= 2);
    expect(extras(svc.calls)[1]).toEqual({ status: 'a', menu: TRAY_MENU });
    link.stop();
  });

  it('does not repeat a refused menu, and tries again after a service error', async () => {
    const svc = fakeService();
    svc.postStatus.value = 400;
    const link = startTrayService(0, { fetch: svc.fetch, retryMs: 10, checkMs: 5, status: 'a' });
    await until(() => extras(svc.calls).length >= 1);
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(extras(svc.calls)).toHaveLength(1);
    svc.postStatus.value = 503;
    link.setStatus('b');
    await until(() => extras(svc.calls).length >= 3);
    svc.postStatus.value = 200;
    const tried = extras(svc.calls).length;
    await until(() => extras(svc.calls).length > tried);
    // taken: no more tries
    const taken = extras(svc.calls).length;
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(extras(svc.calls)).toHaveLength(taken);
    expect(extras(svc.calls).at(-1)).toEqual({ status: 'b', menu: TRAY_MENU });
    link.stop();
  });

  it('hands a quick action from the menu to the page by its address, and Quit to onQuit', async () => {
    const svc = fakeService();
    const actions: string[] = [];
    let quits = 0;
    const link = startTrayService(0, {
      fetch: svc.fetch,
      retryMs: 10,
      checkMs: 5,
      onQuickAction: (url) => actions.push(url),
      onQuit: () => {
        quits += 1;
      },
    });
    await until(() => svc.streams() === 1 && reports(svc.calls).length >= 1);
    svc.emit(
      `event: action\ndata: ${JSON.stringify({ id: 'settings', url: TRAY_ACTIONS[1].url })}\n\n`
    );
    await until(() => actions.length === 1);
    expect(actions).toEqual(['/?open=settings']);
    svc.emit('event: action\ndata: {"id":"quit"}\n\n');
    await until(() => quits === 1);
    expect(actions).toHaveLength(1);
    link.stop();
  });

  it('sends a count that changes, and nothing for the same count again', async () => {
    const svc = fakeService();
    const link = startTrayService(0, { fetch: svc.fetch, retryMs: 10, checkMs: 5 });
    await until(() => reports(svc.calls).length >= 1);
    link.setCount(0);
    link.setCount(3);
    await until(() => reports(svc.calls).length >= 2);
    link.setCount(3);
    link.setCount(0);
    await until(() => reports(svc.calls).length >= 3);
    expect(reports(svc.calls).map((p) => p.count)).toEqual([0, 3, 0]);
    // still one stream: a count change never reconnects
    expect(svc.streams()).toBe(1);
    link.stop();
  });

  it('closes the event stream on stop and does not connect or send again', async () => {
    const svc = fakeService();
    const link = startTrayService(0, { fetch: svc.fetch, retryMs: 10, checkMs: 5 });
    await until(() => svc.streams() === 1);
    link.stop();
    await until(() => svc.aborted() >= 1);
    const seen = svc.calls.length;
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(svc.calls.length).toBe(seen);
    // a count or a line after stop is harmless
    link.setCount(5);
    link.setStatus('after');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(posts(svc.calls).some((p) => p.count === 5 || p.status === 'after')).toBe(false);
  });

  it('is silent when the service is absent: no throw, no unhandled rejection, no output', async () => {
    const failures: unknown[] = [];
    const onRejection = (reason: unknown): void => {
      failures.push(reason);
    };
    process.on('unhandledRejection', onRejection);
    let tries = 0;
    const absent = ((): Promise<Response> => {
      tries += 1;
      return Promise.reject(new TypeError('fetch failed'));
    }) as unknown as typeof fetch;
    const link = startTrayService(2, { fetch: absent, retryMs: 5, checkMs: 5 });
    await until(() => tries >= 2);
    expect(() => link.setCount(4)).not.toThrow();
    expect(() => link.setStatus('x')).not.toThrow();
    expect(() => link.stop()).not.toThrow();
    await new Promise((resolve) => setTimeout(resolve, 30));
    process.off('unhandledRejection', onRejection);
    expect(failures).toEqual([]);
  });

  it('is silent when the service answers an error status', async () => {
    let tries = 0;
    const refusing = ((): Promise<Response> => {
      tries += 1;
      return Promise.resolve(new Response('no', { status: 503 }));
    }) as unknown as typeof fetch;
    const link = startTrayService(0, { fetch: refusing, retryMs: 5, checkMs: 5 });
    await until(() => tries >= 2);
    expect(() => link.stop()).not.toThrow();
  });
});
