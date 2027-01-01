import {
  LE0PARD_DATA_URL,
  LE0PARD_KNOWN_FILES,
  LE0PARD_LIST_URL,
  LITTLEGEX_URL,
  MAX_SERIES,
  isSeriesFileName,
  parseLe0pardFile,
  parseLittleGex,
  type LittleGexSeries,
  type TableSeries,
} from './minifigCodes.js';

/**
 * Reads the two trusted open sources of CMF box codes (LT.SCANNER.MAKE): le0pard/lego-scanner's series files and
 * littleGex/minifig-scanner's series.js, on GitHub. The addresses are fixed here (no caller names a URL); the file names
 * come from GitHub's listing of le0pard's data folder and are checked (`isSeriesFileName`) before a URL is built, and
 * the known list of 1 Jan 2027 stands in when the listing cannot be read. Used by GET /api/minifig-codes/sources
 * (lib/server-api.ts) and by scripts/make-minifig-seed.ts; the getter is handed in, so both fetch their own way.
 */
export type TextGetter = (url: string) => Promise<{ status: number; text: string }>;

export interface SourceRead {
  le0pard: TableSeries[];
  littleGex: LittleGexSeries[];
  /** What could not be read, for the log and the page ("littleGex: 503"). */
  problems: string[];
}

export async function readMinifigSources(get: TextGetter, now: string): Promise<SourceRead> {
  const problems: string[] = [];
  let files = LE0PARD_KNOWN_FILES;
  try {
    const listing = await get(LE0PARD_LIST_URL);
    if (listing.status === 200) {
      const entries: unknown = JSON.parse(listing.text);
      const names = Array.isArray(entries)
        ? entries
            .map((e) => (e && typeof e === 'object' ? (e as { name?: unknown }).name : null))
            .filter((n): n is string => typeof n === 'string' && isSeriesFileName(n))
        : [];
      if (names.length > 0) files = names.slice(0, MAX_SERIES);
    } else {
      problems.push(`le0pard listing: ${listing.status}`);
    }
  } catch (err) {
    problems.push(`le0pard listing: ${err instanceof Error ? err.message : 'unreadable'}`);
  }

  const le0pard: TableSeries[] = [];
  // One file at a time: a dozen small reads, and GitHub is not asked for them all at once.
  for (const file of files) {
    try {
      const res = await get(LE0PARD_DATA_URL + file);
      if (res.status !== 200) {
        problems.push(`le0pard ${file}: ${res.status}`);
        continue;
      }
      const series = parseLe0pardFile(JSON.parse(res.text), now);
      if (series) le0pard.push(series);
      else problems.push(`le0pard ${file}: not a series file`);
    } catch (err) {
      problems.push(`le0pard ${file}: ${err instanceof Error ? err.message : 'unreadable'}`);
    }
  }

  let littleGex: LittleGexSeries[] = [];
  try {
    const res = await get(LITTLEGEX_URL);
    if (res.status === 200) littleGex = parseLittleGex(res.text);
    else problems.push(`littleGex: ${res.status}`);
  } catch (err) {
    problems.push(`littleGex: ${err instanceof Error ? err.message : 'unreadable'}`);
  }
  return { le0pard, littleGex, problems };
}
