/* global H */
// LT.FIRESTORE-QUOTA.FIX-7: checks the price-history copy's IndexedDB adapter (src/lib/priceHistoryCache.ts,
// `indexedDbStore`) in the installed Edge, which no vitest spec can (no fake IndexedDB in the dev dependencies).
//
//   node scripts/price-history-cache-check.cjs
//
// Bundles the module with the root's esbuild, serves one blank page on 127.0.0.1 (a secure context, so IndexedDB
// works), and Playwright starts Edge itself, over its pipe (no remote debugging port; uses the service package's
// playwright-core, npm --prefix service ci). Nothing leaves the machine and no data of anybody's is read. Not in CI.
const path = require('path');
const http = require('http');

const root = path.resolve(__dirname, '..');
const { chromium } = require(path.join(root, 'service', 'node_modules', 'playwright-core'));
const esbuild = require(path.join(root, 'node_modules', 'esbuild'));

const checks = [];
const check = (name, ok, detail = '') => {
  checks.push({ name, ok: !!ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== '' ? ` (${detail})` : ''}`);
};

const rowsOf = (n, from = 0) =>
  Array.from({ length: n }, (_, i) => {
    const day = from + i + 1;
    const iso = new Date(Date.UTC(2026, 0, day, 4, 0, 0)).toISOString();
    return { id: `row${day}`, date: iso.slice(0, 10), createdAt: iso, bricklinkPrice: 100 + day };
  });

async function main() {
  const built = await esbuild.build({
    entryPoints: [path.join(root, 'src', 'lib', 'priceHistoryCache.ts')],
    bundle: true,
    format: 'iife',
    globalName: 'H',
    platform: 'browser',
    write: false,
  });
  const bundle = built.outputFiles[0].text;

  const server = http.createServer((req, res) => {
    res.setHeader('content-type', 'text/html');
    res.end('<!doctype html><title>history cache check</title>');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;

  const browser = await chromium.launch({ channel: 'msedge' });
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(url);
    await page.addScriptTag({ content: bundle });

    // 1. A row set goes in and comes out, dates still ISO strings (structured clone keeps plain data).
    const roundTrip = await page.evaluate(async (rows) => {
      const store = H.indexedDbStore();
      await store.put('acct/set1', { rows, fullReadAt: 1234 });
      const back = await store.get('acct/set1');
      return { same: JSON.stringify(back) === JSON.stringify({ rows, fullReadAt: 1234 }), missing: await store.get('acct/none') };
    }, rowsOf(150));
    check('a put entry reads back unchanged from IndexedDB', roundTrip.same);
    check('an unknown key reads back as nothing', roundTrip.missing === undefined);

    // 2. It is on disk: a reloaded page, with a new store object, still finds it.
    await page.reload();
    await page.addScriptTag({ content: bundle });
    const afterReload = await page.evaluate(async () => {
      const entry = await H.indexedDbStore().get('acct/set1');
      return entry ? { n: entry.rows.length, fullReadAt: entry.fullReadAt } : null;
    });
    check('the copy survives a page reload', afterReload && afterReload.n === 150 && afterReload.fullReadAt === 1234, JSON.stringify(afterReload));

    // 3. The cache on top of it: the second open reads only the rows created since.
    const flow = await page.evaluate(
      async ({ first, more }) => {
        const cache = H.createHistoryCache(H.indexedDbStore());
        await H.indexedDbStore().clear();
        const calls = [];
        const answer = (rows) => ({ rows, settled: rows, fromServer: true });
        const fetchAll = (rows) => ({
          all: async () => (calls.push('all'), answer(rows)),
          since: async (s) => (calls.push('since ' + s), answer(rows.filter((r) => r.createdAt >= s))),
        });
        const key = H.historyCacheKey('acct', 'set2');
        const a = await cache.read(key, fetchAll(first));
        const b = await cache.read(key, fetchAll([...first, ...more]));
        // a second cache object, as after a page reload, sees the copy too
        const cache2 = H.createHistoryCache(H.indexedDbStore());
        const c = await cache2.read(key, fetchAll([...first, ...more]));
        return { calls, a: a.length, b: b.length, c: c.length };
      },
      { first: rowsOf(150), more: rowsOf(2, 150) }
    );
    check('the first open reads all rows', flow.calls[0] === 'all' && flow.a === 150, JSON.stringify(flow.calls));
    check('the second open reads only from the newest cached row and shows all 152', flow.calls[1] && flow.calls[1].startsWith('since ') && flow.b === 152, flow.calls[1]);
    check('a new cache object (after a reload) reads incrementally too', flow.calls[2] && flow.calls[2].startsWith('since ') && flow.c === 152, flow.calls[2]);

    // 4. Sign-out: clear removes every account's copy.
    const afterClear = await page.evaluate(async () => {
      const cache = H.createHistoryCache(H.indexedDbStore());
      await cache.clear();
      const store = H.indexedDbStore();
      return [await store.get('acct/set1'), await store.get(H.historyCacheKey('acct', 'set2'))];
    });
    check('clear (sign-out) removes the copies from IndexedDB', afterClear[0] === undefined && afterClear[1] === undefined);
  } finally {
    await browser.close();
    server.close();
  }

  const failed = checks.filter((c) => !c.ok);
  console.log(failed.length ? `${failed.length} of ${checks.length} checks FAILED` : `all ${checks.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
