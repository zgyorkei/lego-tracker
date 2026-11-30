import { describe, expect, it } from 'vitest';
import { startTrayService, TRAY_APP_NAME, TRAY_COUNT } from './trayService';

const BASE = 'http://127.0.0.1:47380';

interface Call {
  url: string;
  method: string;
  body?: string;
}

/** A fake local service: /health answers, the event stream stays open until aborted, a POST is recorded. */
function fakeService(): {
  fetch: typeof fetch;
  calls: Call[];
  streams: () => number;
  aborted: () => number;
} {
  const calls: Call[] = [];
  let open = 0;
  let abortedCount = 0;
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
          init?.signal?.addEventListener('abort', () => {
            abortedCount += 1;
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
      return Promise.resolve(new Response('{}', { status: 200 }));
    }
    return Promise.resolve(new Response('', { status: 404 }));
  };
  return { fetch: fake as typeof fetch, calls, streams: () => open, aborted: () => abortedCount };
}

async function until(done: () => boolean, ms = 2000): Promise<void> {
  const end = Date.now() + ms;
  while (!done()) {
    if (Date.now() > end) throw new Error('timed out waiting');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

const posts = (calls: Call[]): unknown[] =>
  calls.filter((c) => c.method === 'POST').map((c) => JSON.parse(c.body ?? '{}'));

describe('trayService', () => {
  it('names the app the way the service knows it, and reports no notifications for now', () => {
    expect(TRAY_APP_NAME).toMatch(/^[a-z0-9][a-z0-9-]{0,47}$/);
    expect(TRAY_COUNT).toBe(0);
  });

  it('connects once: one health probe, one event stream, and its first report carries the count', async () => {
    const svc = fakeService();
    const link = startTrayService(TRAY_COUNT, { fetch: svc.fetch, retryMs: 10 });
    await until(() => posts(svc.calls).length >= 1);
    expect(svc.calls.filter((c) => c.url === `${BASE}/health`)).toHaveLength(1);
    expect(svc.streams()).toBe(1);
    expect(posts(svc.calls)[0]).toEqual({ count: 0 });
    link.stop();
  });

  it('sends a count that changes, and nothing for the same count again', async () => {
    const svc = fakeService();
    const link = startTrayService(0, { fetch: svc.fetch, retryMs: 10 });
    await until(() => posts(svc.calls).length >= 1);
    link.setCount(0);
    link.setCount(3);
    await until(() => posts(svc.calls).length >= 2);
    link.setCount(3);
    link.setCount(0);
    await until(() => posts(svc.calls).length >= 3);
    expect(posts(svc.calls)).toEqual([{ count: 0 }, { count: 3 }, { count: 0 }]);
    // still one stream: a count change never reconnects
    expect(svc.streams()).toBe(1);
    link.stop();
  });

  it('closes the event stream on stop and does not connect again', async () => {
    const svc = fakeService();
    const link = startTrayService(0, { fetch: svc.fetch, retryMs: 10 });
    await until(() => svc.streams() === 1);
    link.stop();
    await until(() => svc.aborted() >= 1);
    const seen = svc.calls.length;
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(svc.calls.length).toBe(seen);
    // a count after stop is harmless
    link.setCount(5);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(posts(svc.calls).some((p) => (p as { count: number }).count === 5)).toBe(false);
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
    const link = startTrayService(2, { fetch: absent, retryMs: 5 });
    await until(() => tries >= 2);
    expect(() => link.setCount(4)).not.toThrow();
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
    const link = startTrayService(0, { fetch: refusing, retryMs: 5 });
    await until(() => tries >= 2);
    expect(() => link.stop()).not.toThrow();
  });
});
