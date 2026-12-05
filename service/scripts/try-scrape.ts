// Manual check of the local service's scraper against live shops, outside the
// service host: the kit scraper as lt-lookup and lt-prices run it (a real
// window parked off-screen, en-US, a person-paced pause before each page),
// with one browser only. Usage (from the repo root):
//   npx tsx service/scripts/try-scrape.ts <profileDir> <bundled|msedge|chrome> <amazon|arukereso> <setNumber>...
import type { BrowserChoice } from 'desktop-kit/scraper';
import { createKitPriceScraper } from '../kitScraper';

const TEMPLATES: Record<string, string> = {
  amazon: 'https://www.amazon.de/s?k=lego+{setNumber}',
  arukereso: 'https://www.arukereso.hu/CategorySearch.php?st={setNumber}',
};
const BROWSERS: BrowserChoice[] = ['bundled', 'msedge', 'chrome'];

const [profileDir, browser, sourceId, ...setNumbers] = process.argv.slice(2);
const urlTemplate = TEMPLATES[sourceId];
if (!profileDir || !BROWSERS.includes(browser as BrowserChoice) || !urlTemplate || !setNumbers.length) {
  console.error(
    'usage: try-scrape.ts <profileDir> <bundled|msedge|chrome> <amazon|arukereso> <setNumber>...'
  );
  process.exit(1);
}

async function main() {
  const scraper = createKitPriceScraper({
    dataDir: profileDir,
    warn: (line) => console.warn(`warn: ${line}`),
    scraperOptions: { browsers: { default: [browser as BrowserChoice] } },
  });
  for (const setNumber of setNumbers) {
    const t0 = Date.now();
    const r = await scraper
      .scrapePrice({ id: sourceId, urlTemplate }, setNumber)
      .catch((e) => `ERROR ${e?.message || e}`);
    console.log(`${sourceId} ${setNumber}: ${JSON.stringify(r)} (${Date.now() - t0} ms)`);
  }
  await scraper.close();
}

void main();
