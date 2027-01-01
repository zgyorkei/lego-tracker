import {
  SOURCE_NAMES,
  type Factory,
  type FigureCode,
  type TableFigure,
  type TableSeries,
} from '../../lib/minifigCodes';
import type { CheckOutcome, Resolved, TableState } from './scannerTable';

/**
 * What the Scanner says about a scan (LT.SCANNER.MAKE, the research report's section 9.3: "never show a single figure
 * unless a table row matched; show the source and date of the table; show the factory letter so an odd match is
 * visible"). Pure: `ScannerView` draws what this returns. No dash characters in any text (a spec checks it).
 */

export type ResultTone = 'found' | 'narrowed' | 'series' | 'missing' | 'unknown';

export interface ResultFigure {
  key: string;
  name: string;
  series: string;
  image: string | null;
  /** "Code 6652344, factory S (Czech Republic: UK and EU boxes)", or null in a series list. */
  codeLine: string | null;
  /** "Listed by both sources" or "Listed by le0pard/lego-scanner only". */
  sourceLine: string | null;
}

export interface ResultView {
  tone: ResultTone;
  title: string;
  lines: string[];
  figures: ResultFigure[];
  /** A warning shown in its own colour (a factory that differs from the table's). */
  warning: string | null;
  /** What the automatic update did, when it ran or waited. */
  checkLine: string | null;
}

export const factoryText = (factory: Factory | null): string =>
  factory === 'S'
    ? 'factory S (Czech Republic: UK and EU boxes)'
    : factory === 'R'
      ? 'factory R (Mexico: US and Canada boxes)'
      : 'factory not known';

const sourceLine = (code: FigureCode): string =>
  code.sources.length > 1
    ? `Listed by both sources (${code.sources.map((s) => SOURCE_NAMES[s]).join(' and ')})`
    : `Listed by ${SOURCE_NAMES[code.sources[0] ?? 'le0pard']} only`;

const seriesLabel = (series: TableSeries): string =>
  series.set ? `${series.name} (${series.set})` : series.name;

const figureOf = (
  series: TableSeries,
  figure: TableFigure,
  code: FigureCode | null
): ResultFigure => ({
  key: `${series.id}/${figure.slug}`,
  name: figure.name,
  series: seriesLabel(series),
  image: figure.image,
  codeLine: code ? `Code ${code.code}, ${factoryText(code.factory)}` : null,
  sourceLine: code ? sourceLine(code) : null,
});

const defaultWhen = (ms: number): string =>
  new Date(ms).toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' });

/** What the automatic update did, in a sentence; null when it did not run or wait. */
export function checkText(
  check: CheckOutcome | null,
  found: boolean,
  when = defaultWhen
): string | null {
  if (!check) return null;
  switch (check.kind) {
    case 'added':
      return found
        ? `Found after checking the trusted sources just now: ${check.added} new ${check.added === 1 ? 'code was' : 'codes were'} added to your table.`
        : `The trusted sources were checked just now and ${check.added} new ${check.added === 1 ? 'code was' : 'codes were'} added, but not this one.`;
    case 'nothing-new':
      return 'The trusted sources were checked just now and have no new code that both agree on.';
    case 'waiting':
      return check.reason === 'code'
        ? `The trusted sources did not list this code when they were last checked. They are asked about it again after ${when(check.until)}.`
        : `The trusted sources were checked less than an hour ago. They are checked again after ${when(check.until)}.`;
    case 'failed':
      return `The trusted sources could not be checked: ${check.message}`;
  }
}

export function resultView(resolved: Resolved, when = defaultWhen): ResultView {
  const { lookup, check } = resolved;
  const base = {
    figures: [] as ResultFigure[],
    warning: null as string | null,
    checkLine: null as string | null,
  };
  switch (lookup.kind) {
    case 'figure': {
      const { match } = lookup;
      const read = lookup.read;
      const boxFactory = read.kind === 'figure-code' ? read.factory : null;
      return {
        ...base,
        tone: 'found',
        title: `This is ${match.figure.name}`,
        lines: [
          `${seriesLabel(match.series)}.`,
          'The box code matched one figure in the table. Codes are community data and can be wrong for a print run, so check the figure when you open it.',
        ],
        figures: [figureOf(match.series, match.figure, match.code)],
        warning: lookup.factoryMismatch
          ? `The box says ${factoryText(boxFactory)}, but the table lists this number for ${factoryText(match.code.factory)}. This match is less certain.`
          : null,
        checkLine: checkText(check, true, when),
      };
    }
    case 'candidates': {
      const names = lookup.matches.map((m) => m.figure.name);
      const title =
        names.length === 2
          ? `Could be ${names[0]} or ${names[1]}`
          : `Could be one of ${names.length} figures`;
      return {
        ...base,
        tone: 'narrowed',
        title,
        lines: [
          'The table lists this box code for more than one figure (a misprint or a source error), so it cannot say which one is inside. Check the box again or feel the figure.',
        ],
        figures: lookup.matches.map((m) => figureOf(m.series, m.figure, m.code)),
        checkLine: checkText(check, true, when),
      };
    }
    case 'not-in-table': {
      const read = lookup.read;
      const code = read.kind === 'figure-code' ? read.code : '';
      const factory = read.kind === 'figure-code' ? read.factory : null;
      return {
        ...base,
        tone: 'missing',
        title: 'Figure not recognised',
        lines: [
          `Box code ${code} (${factoryText(factory)}) is not in the table. The table may be missing this print run or a new series.`,
          'Scan the product barcode beside it to see the series, or try again when the sources have it.',
        ],
        checkLine: checkText(check, false, when),
      };
    }
    case 'series':
      return {
        ...base,
        tone: 'series',
        title: seriesLabel(lookup.series),
        lines: [
          'This is the product barcode, the same on every box of the series, so it names the series only. The figure inside is one of these.',
          'Scan the large square code on the bottom of the box to name the figure.',
        ],
        figures: lookup.series.figures.map((f) => figureOf(lookup.series, f, null)),
      };
    case 'unknown-barcode':
      return {
        ...base,
        tone: 'unknown',
        title: 'Series not known',
        lines: [
          `This is a product barcode (${lookup.read.kind === 'product-barcode' ? lookup.read.barcode : ''}). It would name a series only, and this one is not in the app's list of series barcodes.`,
          'Scan the large square code on the bottom of the box to name the figure.',
        ],
      };
    case 'unrecognised':
      return {
        ...base,
        tone: 'unknown',
        title: 'Code not recognised',
        lines: [
          'This is not a collectible minifigure box code. Scan the large square code on the bottom of the box, or type its first seven digits.',
          'Foil bags (Series 6 to 24) and the small square code of early Series 25 and Marvel Studios Series 2 boxes carry no figure code.',
        ],
      };
  }
}

const dayText = (iso: string | null): string => {
  if (!iso) return 'date not known';
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? 'date not known'
    : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
};

/** The table's source and date, always shown under the scanner. */
export function tableLine(state: TableState | null): string {
  if (!state) return 'Loading the box codes...';
  const where =
    state.origin === 'account'
      ? 'kept in your account'
      : state.origin === 'device'
        ? 'kept on this device'
        : 'the copy built into the app';
  const codes = state.series.reduce(
    (n, s) => n + s.figures.reduce((m, f) => m + f.codes.length, 0),
    0
  );
  return `${codes} box codes in ${state.series.length} series: community data from ${SOURCE_NAMES.le0pard} (MIT) and ${SOURCE_NAMES.littleGex}, not LEGO's, ${where}, updated ${dayText(state.date)}.`;
}
