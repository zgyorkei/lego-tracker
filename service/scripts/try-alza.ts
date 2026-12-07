// Manual check of the alza.hu lookup against the live shop, outside the service host: the kit
// scraper as lt-lookup and lt-prices run it (a real window parked off-screen, en-US) reading the
// LEGO category listing page by page (40 pages, 1.5 s apart, so it takes a few minutes), then each
// set looked up in that listing. Usage (from the repo root):
//   npx tsx service/scripts/try-alza.ts <profileDir> <setNumber>...
import { createAlza } from '../../lib/alza.js';
import { createKitPriceScraper } from '../kitScraper';

const [profileDir, ...setNumbers] = process.argv.slice(2);
if (!profileDir || !setNumbers.length) {
  console.error('usage: try-alza.ts <profileDir> <setNumber>...');
  process.exit(1);
}

async function main() {
  const scraper = createKitPriceScraper({
    dataDir: profileDir,
    warn: (line) => console.warn(`warn: ${line}`),
  });
  let pages = 0;
  const alza = createAlza({
    read: async (url) => {
      pages += 1;
      console.log(`page ${pages}: ${url}`);
      return scraper.fetchPageHtml(url);
    },
  });
  const t0 = Date.now();
  for (const setNumber of setNumbers) {
    const found = await alza.lookup(setNumber).catch((e) => `ERROR ${e?.message || e}`);
    console.log(`alza ${setNumber}: ${JSON.stringify(found)} (${Date.now() - t0} ms, ${pages} pages)`);
  }
  await scraper.close();
}

void main();
