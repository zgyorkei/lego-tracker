import { afterEach, describe, expect, it, vi } from 'vitest';
import { LOCAL_SERVICE_URL } from './localService';
import {
  hasLocalBrowser,
  localBrowser,
  localBrowserUrl,
  lookupFetch,
  setLookupServiceUp,
  subscribeLocalBrowser,
} from './platform';

const SERVICE_ROUTE = `${LOCAL_SERVICE_URL}/services/lt-lookup`;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

/** A fetch that answers the service's address with `service` and the website's with 200 "website". */
const fetchWith = (service: () => Promise<Response>) =>
  vi.fn(async (url: string) =>
    url.startsWith(LOCAL_SERVICE_URL) ? service() : json({ from: 'website' })
  ) as unknown as typeof fetch;

const urls = (f: typeof fetch) => vi.mocked(f).mock.calls.map((c) => c[0]);

describe('the local browser on the website', () => {
  afterEach(() => setLookupServiceUp(false));

  it('is nobody until the lookup service is up, and tells its listeners', () => {
    expect(localBrowser()).toBeNull();
    const listener = vi.fn();
    const unsubscribe = subscribeLocalBrowser(listener);
    setLookupServiceUp(true);
    setLookupServiceUp(true);
    expect(localBrowser()).toBe('service');
    expect(hasLocalBrowser()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    setLookupServiceUp(false);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("asks the website's route while the service is not up", async () => {
    const f = fetchWith(async () => json({ from: 'service' }));
    const res = await lookupFetch('/api/lego/31393', undefined, f);
    expect(await res.json()).toEqual({ from: 'website' });
    expect(urls(f)).toEqual(['/api/lego/31393']);
  });

  it("asks the service's route while it is up, with the query and the body", async () => {
    setLookupServiceUp(true);
    const f = fetchWith(async () => json({ from: 'service' }));
    const body = JSON.stringify({ setNumbers: ['31393'], sources: [] });
    const res = await lookupFetch(
      '/api/prices-batch?x=1',
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body },
      f
    );
    expect(await res.json()).toEqual({ from: 'service' });
    const [url, init] = vi.mocked(f).mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${SERVICE_ROUTE}/api/prices-batch?x=1`);
    expect(init).toMatchObject({ method: 'POST', body, cache: 'no-store' });
  });

  it("falls back to the website's route when the host says the service is not running", async () => {
    setLookupServiceUp(true);
    const f = fetchWith(async () => json({ error: 'Service not running', state: 'stopping' }, 503));
    const res = await lookupFetch('/api/minifigures/71045', undefined, f);
    expect(await res.json()).toEqual({ from: 'website' });
    expect(urls(f)).toEqual([`${SERVICE_ROUTE}/api/minifigures/71045`, '/api/minifigures/71045']);
    expect(localBrowser()).toBeNull();
  });

  it('falls back when the service is not registered or nothing answers', async () => {
    setLookupServiceUp(true);
    const missing = fetchWith(async () => json({ error: 'No such service' }, 404));
    expect(
      await (await lookupFetch('/api/batch-images', { method: 'POST' }, missing)).json()
    ).toEqual({ from: 'website' });
    setLookupServiceUp(true);
    const refused = fetchWith(async () => {
      throw new TypeError('Failed to fetch');
    });
    expect(
      await (await lookupFetch('/api/prices/31393', { method: 'POST' }, refused)).json()
    ).toEqual({ from: 'website' });
    expect(localBrowser()).toBeNull();
  });

  it("passes the service's own failures through: the browser did not start, a bad set number", async () => {
    setLookupServiceUp(true);
    const down = fetchWith(async () =>
      json({ error: "The local service's browser did not start", scraperUnavailable: true }, 503)
    );
    const res = await lookupFetch('/api/lego/31393', undefined, down);
    expect(res.status).toBe(503);
    expect((await res.json()).scraperUnavailable).toBe(true);
    expect(urls(down)).toHaveLength(1);
    const bad = fetchWith(async () => json({ error: 'Not found' }, 404));
    expect((await lookupFetch('/api/lego/31393', undefined, bad)).status).toBe(404);
    expect(localBrowser()).toBe('service');
  });

  it("sends teaching only to a local browser, never to the website's route", () => {
    expect(localBrowserUrl('/api/teach-source')).toBeNull();
    setLookupServiceUp(true);
    expect(localBrowserUrl('/api/teach-source')).toBe(`${SERVICE_ROUTE}/api/teach-source`);
  });

  it('does not ask the website again for a request the page cancelled', async () => {
    setLookupServiceUp(true);
    const controller = new AbortController();
    const f = fetchWith(async () => {
      controller.abort();
      throw new DOMException('aborted', 'AbortError');
    });
    await expect(lookupFetch('/api/lego/31393', { signal: controller.signal }, f)).rejects.toThrow(
      'aborted'
    );
    expect(urls(f)).toHaveLength(1);
  });
});
