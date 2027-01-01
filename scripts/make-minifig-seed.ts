// LT.SCANNER.MAKE: makes lib/minifig-codes-seed.json, the snapshot the Scanner's code table starts from.
//
//   npx tsx scripts/make-minifig-seed.ts
//
// Reads le0pard/lego-scanner's series files (MIT, see lib/minifig-codes-NOTICE.md) and littleGex/minifig-scanner's
// series.js from GitHub through lib/minifigSources.ts, keeps every le0pard code and marks the ones littleGex lists for
// the same figure as agreed by both. Run it by hand when a series launches; the app also adds agreed codes by itself
// (GET /api/minifig-codes/sources). Then run `npm run format`.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { combineSources } from '../lib/minifigCodes.ts';
import { readMinifigSources } from '../lib/minifigSources.ts';

const now = new Date().toISOString();
const read = await readMinifigSources(async (url) => {
  const res = await fetch(url, {
    redirect: 'error',
    headers: { 'User-Agent': 'lego-tracker-seed (github.com/zgyorkei/lego-tracker)' },
  });
  return { status: res.status, text: await res.text() };
}, now);

if (read.problems.length > 0) console.warn('Not read:', read.problems.join('; '));
const series = combineSources(read.le0pard, read.littleGex, 'all');
const codes = series.reduce((n, s) => n + s.figures.reduce((m, f) => m + f.codes.length, 0), 0);
const agreed = series.reduce(
  (n, s) => n + s.figures.reduce((m, f) => m + f.codes.filter((c) => c.sources.length > 1).length, 0),
  0
);
const seed = {
  about:
    'CMF box codes seeded from le0pard/lego-scanner (MIT, https://github.com/le0pard/lego-scanner), cross-checked with littleGex/minifig-scanner (https://github.com/littleGex/minifig-scanner). See lib/minifig-codes-NOTICE.md.',
  fetchedAt: now,
  series,
};
writeFileSync(join(import.meta.dirname, '..', 'lib', 'minifig-codes-seed.json'), JSON.stringify(seed, null, 2) + '\n');
console.log(`${series.length} series, ${codes} codes (${agreed} agreed by both sources)`);
