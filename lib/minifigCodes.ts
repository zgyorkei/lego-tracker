/**
 * The collectible minifigure box codes (LT.SCANNER.MAKE, from the research report
 * docs/reports/minifig-scanner-research.md, sections 3 and 9).
 *
 * Since Series 25's later print runs a CMF cardboard box carries a large Data Matrix whose first field is a
 * seven-digit number that names the figure inside, and whose five-character field (also printed under the square)
 * has the factory as its 4th character: S = Czech Republic (UK and EU boxes), R = Mexico (US and Canada). LEGO
 * publishes no table of those numbers, so the table is community data: seeded from le0pard/lego-scanner (MIT) and
 * cross-checked with littleGex/minifig-scanner. The ordinary EAN/UPC names the series only, never the figure.
 *
 * Pure, no imports: the server route (lib/server-api.ts), the seed script (scripts/make-minifig-seed.ts) and the page
 * (src/lib/scannerTable.ts, src/components/ScannerView.tsx) share it.
 */

export type Factory = 'S' | 'R';
/** Where a code came from: le0pard/lego-scanner or littleGex/minifig-scanner. */
export type CodeSource = 'le0pard' | 'littleGex';

export interface FigureCode {
  /** The seven-digit number, as a string (it is an identifier, not an amount). */
  code: string;
  factory: Factory | null;
  /** The production year digit le0pard notes, when it does. */
  year: string | null;
  /** Every source that lists this code for this figure; two means they agree. */
  sources: CodeSource[];
}

export interface TableFigure {
  slug: string;
  name: string;
  /** A picture of the figure from the source (le0pard's repository), or null. */
  image: string | null;
  codes: FigureCode[];
}

export interface TableSeries {
  /** le0pard's series slug ("series-30", "shrek-series"); also the Firestore document id. */
  id: string;
  name: string;
  /** The LEGO set number of the random box ("71054"), when a source names it. */
  set: string | null;
  year: number | null;
  figures: TableFigure[];
  /** ISO time the series was last written. */
  updatedAt: string;
}

/** Caps shared with firestore.rules (minifigCodes): a series document stays small and well formed. */
export const MAX_FIGURES_PER_SERIES = 40;
export const MAX_CODES_PER_FIGURE = 12;
export const MAX_SERIES = 60;

export const SOURCE_NAMES: Record<CodeSource, string> = {
  le0pard: 'le0pard/lego-scanner',
  littleGex: 'littleGex/minifig-scanner',
};

export const LE0PARD_DATA_URL =
  'https://raw.githubusercontent.com/le0pard/lego-scanner/main/src/lib/data/';
export const LE0PARD_LIST_URL =
  'https://api.github.com/repos/le0pard/lego-scanner/contents/src/lib/data';
export const LE0PARD_IMAGE_BASE =
  'https://raw.githubusercontent.com/le0pard/lego-scanner/main/src/lib';
export const LITTLEGEX_URL =
  'https://raw.githubusercontent.com/littleGex/minifig-scanner/main/series.js';

/** le0pard's files on 1 Jan 2027, used when GitHub's listing cannot be read (60 calls an hour without a key). */
export const LE0PARD_KNOWN_FILES = [
  'dungeons-and-dragons.json',
  'f1-race-cars.json',
  'mighty-machines-series-1.json',
  'series-25.json',
  'series-26.json',
  'series-27.json',
  'series-28.json',
  'series-29.json',
  'series-30.json',
  'shrek-series.json',
  'spiderman-spiderverse.json',
];

/** A file name from the listing that may be fetched: a plain slug and .json, so no path can be built from it. */
export const isSeriesFileName = (name: string): boolean =>
  /^[a-z0-9][a-z0-9-]{0,60}\.json$/.test(name);

/** littleGex's keys for the series le0pard also has (its own keys are short: "s30", "dnd"). */
const LITTLEGEX_SERIES: Record<string, string> = {
  dnd: 'dungeons-and-dragons',
  shrek: 'shrek-series',
  spiderverse: 'spiderman-spiderverse',
};

export function seriesIdOfLittleGex(key: string): string {
  const k = key.trim().toLowerCase();
  if (LITTLEGEX_SERIES[k]) return LITTLEGEX_SERIES[k];
  const n = /^s(\d{1,3})$/.exec(k);
  if (n) return `series-${Number(n[1])}`;
  return `lg-${k.replace(/[^a-z0-9-]/g, '')}`.slice(0, 64);
}

/**
 * The series barcodes checked by hand (report section 9.2, the EAN step): the ordinary product barcode is the same on
 * every box of a series, so it names the series and never the figure. Only numbers that were verified are listed.
 */
export const SERIES_BARCODES: Record<string, string> = {
  '673419391900': 'series-25',
  '5702017595573': 'series-25',
  '673419424295': 'series-29',
  '5702018066980': 'series-29',
};

/** Set numbers a source does not carry: 71045 is Brickset's (report section 3). */
const KNOWN_SET_NUMBERS: Record<string, string> = { 'series-25': '71045' };

// ---------------------------------------------------------------------------------------------------------------
// Reading what a camera (or the user) gave

export type ScanRead =
  | {
      kind: 'figure-code';
      code: string;
      factory: Factory | null;
      /** The five-character field ("245S3"), when the payload had one. */
      production: string | null;
      raw: string;
    }
  | { kind: 'product-barcode'; barcode: string; raw: string }
  | { kind: 'unknown'; raw: string };

/**
 * What a scanned payload or a typed code is. The large Data Matrix reads like `6472867 245S3 13916839 000341`: the
 * first field of exactly seven digits is the figure number, a five-character field with a letter 4th gives the factory.
 * A typed seven-digit number is a figure code with no factory, with the factory when a lone S or R follows it
 * ("6652344S" or "6652344 S"); 8, 12 or 13 digits alone are a product barcode.
 */
export function readScan(input: string): ScanRead {
  const raw = input
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .trim()
    .slice(0, 200);
  const fields = raw.split(/[\s,;]+/).filter(Boolean);
  if (fields.length === 0) return { kind: 'unknown', raw };
  if (fields.length === 1 && /^(\d{8}|\d{12}|\d{13})$/.test(fields[0])) {
    return { kind: 'product-barcode', barcode: fields[0], raw };
  }
  const short =
    fields.length === 1
      ? fields[0]
      : fields.length === 2 && /^[SR]$/i.test(fields[1])
        ? fields.join('')
        : null;
  const typed = short ? /^(\d{7})([SR])$/i.exec(short) : null;
  if (typed) {
    const factory = typed[2].toUpperCase() as Factory;
    return { kind: 'figure-code', code: typed[1], factory, production: null, raw };
  }
  const code = fields.find((f) => /^\d{7}$/.test(f));
  if (!code) return { kind: 'unknown', raw };
  const production =
    fields.find((f) => /^[0-9A-Z]{3}[A-Z][0-9A-Z]$/i.test(f))?.toUpperCase() ?? null;
  const letter = production?.[3];
  const factory: Factory | null = letter === 'S' || letter === 'R' ? letter : null;
  return { kind: 'figure-code', code, factory, production, raw };
}

// ---------------------------------------------------------------------------------------------------------------
// Looking a read up in the table

export interface CodeMatch {
  series: TableSeries;
  figure: TableFigure;
  code: FigureCode;
}

export type Lookup =
  /** One figure holds the number: the answer, with the factory the table and the box name. */
  | { kind: 'figure'; read: ScanRead; match: CodeMatch; factoryMismatch: boolean }
  /** Two or more figures hold the number (a misprint, or a source error): the candidates, never one guess. */
  | { kind: 'candidates'; read: ScanRead; matches: CodeMatch[] }
  /** A figure code that no row holds. */
  | { kind: 'not-in-table'; read: ScanRead }
  /** A product barcode of a known series: the series, and every figure it may be. */
  | { kind: 'series'; read: ScanRead; series: TableSeries }
  /** A product barcode the series table does not know. */
  | { kind: 'unknown-barcode'; read: ScanRead }
  /** Neither a figure code nor a product barcode. */
  | { kind: 'unrecognised'; read: ScanRead };

export function findCode(table: readonly TableSeries[], code: string): CodeMatch[] {
  const out: CodeMatch[] = [];
  for (const series of table) {
    for (const figure of series.figures) {
      const hit = figure.codes.find((c) => c.code === code);
      if (hit) out.push({ series, figure, code: hit });
    }
  }
  return out;
}

export function lookupScan(table: readonly TableSeries[], read: ScanRead): Lookup {
  if (read.kind === 'product-barcode') {
    const id = SERIES_BARCODES[read.barcode];
    const series = id ? table.find((s) => s.id === id) : undefined;
    return series ? { kind: 'series', read, series } : { kind: 'unknown-barcode', read };
  }
  if (read.kind === 'unknown') return { kind: 'unrecognised', read };
  const matches = findCode(table, read.code);
  if (matches.length === 0) return { kind: 'not-in-table', read };
  // The same figure listed twice (two series files naming one figure) is still one answer.
  const figures = new Set(matches.map((m) => `${m.series.id}/${m.figure.slug}`));
  if (figures.size > 1) return { kind: 'candidates', read, matches };
  const match = matches[0];
  const factoryMismatch =
    read.factory != null && match.code.factory != null && read.factory !== match.code.factory;
  return { kind: 'figure', read, match, factoryMismatch };
}

// ---------------------------------------------------------------------------------------------------------------
// The two sources

const str = (v: unknown, max: number): string | null =>
  typeof v === 'string' && v.trim() !== '' ? v.trim().slice(0, max) : null;

/** One of le0pard's series files (`src/lib/data/<series>.json`), as a table series with le0pard as the source. */
export function parseLe0pardFile(json: unknown, now: string): TableSeries | null {
  if (!json || typeof json !== 'object') return null;
  const data = json as Record<string, unknown>;
  const id = str(data.series, 64);
  if (!id || !/^[a-z0-9][a-z0-9-]*$/.test(id) || !Array.isArray(data.minifigures)) return null;
  const figures: TableFigure[] = [];
  for (const entry of data.minifigures.slice(0, MAX_FIGURES_PER_SERIES)) {
    if (!entry || typeof entry !== 'object') continue;
    const f = entry as Record<string, unknown>;
    const name = str(f.name, 80);
    const slug = str(f.slug, 80) ?? (name ? slugOf(name) : null);
    if (!name || !slug) continue;
    const image = str(f.imagePath, 200);
    const codes: FigureCode[] = [];
    for (const idEntry of Array.isArray(f.identifiers) ? f.identifiers : []) {
      const i = (idEntry ?? {}) as Record<string, unknown>;
      const code =
        typeof i.code === 'string' || typeof i.code === 'number' ? String(i.code).trim() : '';
      if (!/^\d{7}$/.test(code) || codes.some((c) => c.code === code)) continue;
      const factory = i.factory === 'S' || i.factory === 'R' ? i.factory : null;
      codes.push({ code, factory, year: str(i.year, 4), sources: ['le0pard'] });
    }
    figures.push({
      slug,
      name,
      image:
        image && /^\/assets\/[a-z0-9/_.-]+\.(jpg|jpeg|png|webp)$/i.test(image)
          ? LE0PARD_IMAGE_BASE + image
          : null,
      codes: codes.slice(0, MAX_CODES_PER_FIGURE),
    });
  }
  if (figures.length === 0) return null;
  const year =
    typeof data.releaseYear === 'number' && Number.isInteger(data.releaseYear)
      ? data.releaseYear
      : null;
  return {
    id,
    name: str(data.displayName, 80) ?? id,
    set: KNOWN_SET_NUMBERS[id] ?? null,
    year,
    figures,
    updatedAt: now,
  };
}

export interface LittleGexSeries {
  key: string;
  name: string;
  set: string | null;
  figures: { id: string; name: string; codes: string[] }[];
}

/**
 * littleGex's `series.js` is JavaScript (`window.SERIES = [ ... ];`, bare keys, comments, trailing commas), not JSON.
 * It is turned into JSON by a small tokenizer and parsed; it is never evaluated. Anything else in it (a function, a
 * variable) is refused, so a changed file gives no data rather than a wrong one.
 */
export function littleGexToJson(source: string): string {
  const start = source.search(/SERIES\s*=\s*\[/);
  if (start < 0) throw new Error('series.js has no SERIES list');
  let i = source.indexOf('[', start);
  let out = '';
  let depth = 0;
  const n = source.length;
  const dropTrailingComma = () => {
    out = out.replace(/,\s*$/, '');
  };
  while (i < n) {
    const ch = source[i];
    if (ch === '/' && source[i + 1] === '/') {
      while (i < n && source[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && source[i + 1] === '*') {
      const end = source.indexOf('*/', i + 2);
      if (end < 0) throw new Error('series.js has an unclosed comment');
      i = end + 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      let j = i + 1;
      let value = '';
      while (j < n && source[j] !== ch) {
        if (source[j] === '\\') {
          const next = source[j + 1];
          const map: Record<string, string> = {
            n: '\n',
            t: '\t',
            r: '\r',
            '\\': '\\',
            '"': '"',
            "'": "'",
          };
          if (next === undefined || !(next in map))
            throw new Error('series.js has an escape that is not read');
          value += map[next];
          j += 2;
          continue;
        }
        if (source[j] === '\n') throw new Error('series.js has an unclosed string');
        value += source[j];
        j++;
      }
      if (j >= n) throw new Error('series.js has an unclosed string');
      out += JSON.stringify(value);
      i = j + 1;
      continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      let j = i;
      while (j < n && /[A-Za-z0-9_$]/.test(source[j])) j++;
      const word = source.slice(i, j);
      let k = j;
      while (k < n && /\s/.test(source[k])) k++;
      if (source[k] === ':') out += JSON.stringify(word);
      else if (word === 'true' || word === 'false' || word === 'null') out += word;
      else throw new Error(`series.js has "${word.slice(0, 20)}" where data was expected`);
      i = j;
      continue;
    }
    if (ch === '[' || ch === '{') {
      depth++;
      out += ch;
      i++;
      continue;
    }
    if (ch === ']' || ch === '}') {
      dropTrailingComma();
      out += ch;
      depth--;
      i++;
      if (depth === 0) return out;
      continue;
    }
    if (/[\d\s,:.-]/.test(ch)) {
      out += ch;
      i++;
      continue;
    }
    throw new Error(`series.js has "${ch}" where data was expected`);
  }
  throw new Error('series.js ends inside the SERIES list');
}

export function parseLittleGex(source: string): LittleGexSeries[] {
  const data: unknown = JSON.parse(littleGexToJson(source));
  if (!Array.isArray(data)) return [];
  const out: LittleGexSeries[] = [];
  for (const entry of data.slice(0, MAX_SERIES)) {
    const s = (entry ?? {}) as Record<string, unknown>;
    const key = str(s.key, 40);
    if (!key || !Array.isArray(s.figures)) continue;
    const figures = s.figures
      .map((raw: unknown) => {
        const f = (raw ?? {}) as Record<string, unknown>;
        const codes = Array.isArray(f.codes)
          ? [...new Set(f.codes.map((c) => String(c).trim()).filter((c) => /^\d{7}$/.test(c)))]
          : [];
        return { id: str(f.id, 40) ?? '', name: str(f.name, 80) ?? '', codes };
      })
      .filter((f) => f.name !== '' && f.codes.length > 0);
    const set = str(s.set, 10);
    out.push({
      key,
      name: str(s.name, 80) ?? key,
      set: set && /^\d{4,7}$/.test(set) ? set : null,
      figures,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Combining the sources, and adding to a table

export const slugOf = (name: string): string =>
  name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80);

/** Two sources name one figure when the names match with case, spaces and marks folded ("Robot T. rex"). */
const nameKey = (name: string): string => slugOf(name).replace(/_/g, '');
export const sameFigureName = (a: string, b: string): boolean => {
  const x = nameKey(a);
  const y = nameKey(b);
  return (
    x !== '' && (x === y || (Math.min(x.length, y.length) >= 5 && (x.includes(y) || y.includes(x))))
  );
};

/**
 * le0pard's series with littleGex's agreement marked. `all` keeps every le0pard code (the seed: one source is shown
 * as one source); `agreed` keeps only the codes littleGex lists for the same figure of the same series (the report's
 * rule for adding codes: two sources agree). littleGex's set number fills a series that has none.
 */
export function combineSources(
  le0pard: readonly TableSeries[],
  littleGex: readonly LittleGexSeries[],
  mode: 'all' | 'agreed'
): TableSeries[] {
  const byId = new Map(littleGex.map((s) => [seriesIdOfLittleGex(s.key), s]));
  const out: TableSeries[] = [];
  for (const series of le0pard) {
    const other = byId.get(series.id);
    const figures: TableFigure[] = [];
    for (const figure of series.figures) {
      const twin = other?.figures.find((f) => sameFigureName(f.name, figure.name));
      const codes = figure.codes
        .map((c): FigureCode => {
          const agreed = twin?.codes.includes(c.code) ?? false;
          return { ...c, sources: agreed ? ['le0pard', 'littleGex'] : ['le0pard'] };
        })
        .filter((c) => mode === 'all' || c.sources.length > 1);
      if (codes.length > 0 || mode === 'all') figures.push({ ...figure, codes });
    }
    if (figures.some((f) => f.codes.length > 0)) {
      out.push({ ...series, set: series.set ?? other?.set ?? null, figures });
    }
  }
  return out;
}

/**
 * Adds to `current` what `incoming` has that it lacks: a new series, a new figure, a new code, or a second source for a
 * code already held. Nothing held is removed or renamed (a code once in the table stays, the user's data is never
 * thinned by a source dropping it). `changed` lists the series to write, whole.
 */
export function addNewCodes(
  current: readonly TableSeries[],
  incoming: readonly TableSeries[],
  now: string
): { table: TableSeries[]; changed: TableSeries[]; added: number } {
  const table = current.map((s) => s);
  const changed: TableSeries[] = [];
  let added = 0;
  for (const inc of incoming) {
    const at = table.findIndex((s) => s.id === inc.id);
    if (at < 0) {
      if (table.length >= MAX_SERIES) continue;
      const fresh = { ...inc, updatedAt: now };
      table.push(fresh);
      changed.push(fresh);
      added += inc.figures.reduce((sum, f) => sum + f.codes.length, 0);
      continue;
    }
    const held = table[at];
    let touched = false;
    const figures = held.figures.map((f) => ({ ...f, codes: f.codes.map((c) => ({ ...c })) }));
    for (const incFigure of inc.figures) {
      let figure = figures.find(
        (f) => f.slug === incFigure.slug || sameFigureName(f.name, incFigure.name)
      );
      if (!figure) {
        if (figures.length >= MAX_FIGURES_PER_SERIES) continue;
        figure = { ...incFigure, codes: [] };
        figures.push(figure);
        touched = true;
      }
      for (const c of incFigure.codes) {
        const have = figure.codes.find((h) => h.code === c.code);
        if (!have) {
          if (figure.codes.length >= MAX_CODES_PER_FIGURE) continue;
          figure.codes.push({ ...c });
          added++;
          touched = true;
        } else {
          const sources = [...new Set([...have.sources, ...c.sources])];
          if (sources.length !== have.sources.length) {
            have.sources = sources;
            touched = true;
          }
        }
      }
      if (!figure.image && incFigure.image) {
        figure.image = incFigure.image;
        touched = true;
      }
    }
    if (touched || (!held.set && inc.set)) {
      const next = { ...held, set: held.set ?? inc.set, figures, updatedAt: now };
      table[at] = next;
      changed.push(next);
    }
  }
  return { table, changed, added };
}

/** The newest `updatedAt` of the table, for "codes updated ...". */
export const tableDate = (table: readonly TableSeries[]): string | null =>
  table.reduce<string | null>(
    (best, s) => (best == null || s.updatedAt > best ? s.updatedAt : best),
    null
  );

/** A table series read back from storage (Firestore or the device), checked field by field; null when unusable. */
export function toTableSeries(id: string, value: unknown): TableSeries | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  const name = str(v.name, 80);
  if (!name || !Array.isArray(v.figures)) return null;
  const figures: TableFigure[] = [];
  for (const raw of v.figures.slice(0, MAX_FIGURES_PER_SERIES)) {
    const f = (raw ?? {}) as Record<string, unknown>;
    const fname = str(f.name, 80);
    const slug = str(f.slug, 80);
    if (!fname || !slug) continue;
    const codes: FigureCode[] = (Array.isArray(f.codes) ? f.codes : [])
      .slice(0, MAX_CODES_PER_FIGURE)
      .map((rc: unknown) => {
        const c = (rc ?? {}) as Record<string, unknown>;
        const sources = (Array.isArray(c.sources) ? c.sources : []).filter(
          (s): s is CodeSource => s === 'le0pard' || s === 'littleGex'
        );
        return {
          code: typeof c.code === 'string' ? c.code : '',
          factory: c.factory === 'S' || c.factory === 'R' ? c.factory : null,
          year: str(c.year, 4),
          sources: sources.length > 0 ? [...new Set(sources)] : ['le0pard'],
        } satisfies FigureCode;
      })
      .filter((c) => /^\d{7}$/.test(c.code));
    const image = str(f.image, 300);
    figures.push({
      slug,
      name: fname,
      image: image && image.startsWith('https://') ? image : null,
      codes,
    });
  }
  return {
    id,
    name,
    set: str(v.set, 10),
    year: typeof v.year === 'number' && Number.isInteger(v.year) ? v.year : null,
    figures,
    updatedAt: str(v.updatedAt, 40) ?? '',
  };
}
