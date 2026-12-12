// Manual probe of a shop page through the kit's real-window scraper (the one lt-prices
// uses, over Playwright's pipe, no debugging port). Saves each page's HTML and prints
// the outcome. Usage (from the repo root):
//   npx tsx service/scripts/probe-alza.ts <outDir> <profileDir> <url>...
import fs from 'node:fs';
import path from 'node:path';
import { Scraper } from 'desktop-kit/scraper';
import { BROWSER_PLAN } from '../kitScraper';

const [outDir, profileDir, ...urls] = process.argv.slice(2);
if (!outDir || !profileDir || !urls.length) {
  console.error('usage: probe-alza.ts <outDir> <profileDir> <url>...');
  process.exit(1);
}
fs.mkdirSync(outDir, { recursive: true });

async function main() {
  const scraper = new Scraper({
    profileRoot: path.join(profileDir, 'browsers'),
    browsers: BROWSER_PLAN,
    locale: 'en-US',
    warn: (line) => console.warn(`warn: ${line}`),
  });
  let n = 0;
  for (const url of urls) {
    const t0 = Date.now();
    try {
      const out = await scraper.withPage(url, async (s) => {
        const opened = await s.open(url);
        const html = await s.page.content();
        const file = path.join(outDir, `page-${++n}.html`);
        fs.writeFileSync(file, html);
        return { opened, browser: s.browser, finalUrl: s.page.url(), title: await s.page.title(), bytes: html.length, file };
      });
      console.log(`${url}\n  ${JSON.stringify(out)} (${Date.now() - t0} ms)`);
    } catch (e) {
      console.log(`${url}\n  ERROR ${(e as Error)?.message || e}`);
    }
  }
  await scraper.close();
}

void main();
