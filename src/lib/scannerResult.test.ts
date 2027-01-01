import { describe, expect, it } from 'vitest';
import { lookupScan, readScan, type TableSeries } from '../../lib/minifigCodes';
import { CAMERA_PROBLEM_TEXT } from './barcodeReader';
import { checkText, factoryText, resultView, tableLine } from './scannerResult';
import type { CheckOutcome, Resolved } from './scannerTable';

// LT.SCANNER.MAKE: what the Scanner says (report section 9.3: never one figure unless a row matched; the source and
// date of the table; the factory letter shown).

const when = () => 'Fri 11:00';
const code = (c: string, factory: 'S' | 'R', both = false) => ({
  code: c,
  factory,
  year: null,
  sources: both ? (['le0pard', 'littleGex'] as const).slice() : (['le0pard'] as const).slice(),
});
const TABLE: TableSeries[] = [
  {
    id: 'series-25',
    name: 'Series 25',
    set: '71045',
    year: 2024,
    updatedAt: '2027-01-01T09:00:00.000Z',
    figures: [
      {
        slug: 'sprinter',
        name: 'Sprinter',
        image: 'https://raw.githubusercontent.com/le0pard/lego-scanner/main/src/lib/assets/x.jpg',
        codes: [code('6472867', 'S', true), code('6471966', 'R')],
      },
      { slug: 'goatherd', name: 'Goatherd', image: null, codes: [code('6472860', 'S')] },
      { slug: 'twin-a', name: 'Twin A', image: null, codes: [code('6472000', 'S')] },
      { slug: 'twin-b', name: 'Twin B', image: null, codes: [code('6472000', 'S')] },
    ],
  },
];
const view = (input: string, check: CheckOutcome | null = null) =>
  resultView({ lookup: lookupScan(TABLE, readScan(input)), check } satisfies Resolved, when);

describe('the words of each result', () => {
  it('names the one figure that matched, its series with the set number, its code, factory and sources', () => {
    const v = view('6472867 245S3');
    expect(v.tone).toBe('found');
    expect(v.title).toBe('This is Sprinter');
    expect(v.lines[0]).toBe('Series 25 (71045).');
    expect(v.figures).toHaveLength(1);
    expect(v.figures[0]).toMatchObject({
      name: 'Sprinter',
      series: 'Series 25 (71045)',
      codeLine: 'Code 6472867, factory S (Czech Republic: UK and EU boxes)',
      sourceLine: 'Listed by both sources (le0pard/lego-scanner and littleGex/minifig-scanner)',
    });
    expect(v.figures[0].image).toContain('raw.githubusercontent.com');
    expect(v.warning).toBeNull();
    expect(view('6471966').figures[0].sourceLine).toBe('Listed by le0pard/lego-scanner only');
  });

  it('warns when the box names another factory than the table', () => {
    expect(view('6472867 245R3').warning).toMatch(/less certain/);
  });

  it('shows every candidate, never one guess, when a code names two figures', () => {
    const v = view('6472000');
    expect(v.tone).toBe('narrowed');
    expect(v.title).toBe('Could be Twin A or Twin B');
    expect(v.figures.map((f) => f.name)).toEqual(['Twin A', 'Twin B']);
  });

  it('says a code that is not in the table, with what the automatic update did', () => {
    const v = view('6999999 245S3', { kind: 'nothing-new', checkedAt: 'x' });
    expect(v.tone).toBe('missing');
    expect(v.title).toBe('Figure not recognised');
    expect(v.lines[0]).toContain(
      'Box code 6999999 (factory S (Czech Republic: UK and EU boxes)) is not in the table'
    );
    expect(v.checkLine).toBe(
      'The trusted sources were checked just now and have no new code that both agree on.'
    );
    expect(v.figures).toEqual([]);
  });

  it('names the series of a product barcode and lists its figures, never one of them', () => {
    const v = view('5702017595573');
    expect(v.tone).toBe('series');
    expect(v.title).toBe('Series 25 (71045)');
    expect(v.figures.map((f) => f.name)).toEqual(['Sprinter', 'Goatherd', 'Twin A', 'Twin B']);
    expect(v.figures.every((f) => f.codeLine === null)).toBe(true);
  });

  it('says an unknown barcode and an unrecognised code apart', () => {
    expect(view('5702017000000').title).toBe('Series not known');
    const v = view('hello');
    expect(v.title).toBe('Code not recognised');
    expect(v.lines.join(' ')).toMatch(/Foil bags \(Series 6 to 24\)/);
  });

  it('words every outcome of the automatic update', () => {
    expect(checkText(null, true)).toBeNull();
    expect(checkText({ kind: 'added', added: 1, checkedAt: 'x' }, true)).toMatch(
      /1 new code was added/
    );
    expect(checkText({ kind: 'added', added: 3, checkedAt: 'x' }, false)).toMatch(
      /3 new codes were added, but not this one/
    );
    expect(checkText({ kind: 'waiting', until: 0, reason: 'hourly' }, false, when)).toMatch(
      /less than an hour ago.*Fri 11:00/
    );
    expect(checkText({ kind: 'waiting', until: 0, reason: 'code' }, false, when)).toMatch(
      /did not list this code.*Fri 11:00/
    );
    expect(checkText({ kind: 'failed', message: 'HTTP 502' }, false)).toBe(
      'The trusted sources could not be checked: HTTP 502'
    );
  });

  it('names the factories', () => {
    expect(factoryText('R')).toBe('factory R (Mexico: US and Canada boxes)');
    expect(factoryText(null)).toBe('factory not known');
  });

  it('always says where the table comes from and that it is community data', () => {
    expect(tableLine(null)).toBe('Loading the box codes...');
    const line = tableLine({
      series: TABLE,
      origin: 'account',
      date: '2027-01-01T09:00:00.000Z',
      problem: null,
    });
    expect(line).toMatch(
      /^5 box codes in 1 series: community data from le0pard\/lego-scanner \(MIT\) and littleGex\/minifig-scanner, not LEGO's, kept in your account, updated /
    );
    expect(tableLine({ series: [], origin: 'seed', date: null, problem: null })).toMatch(
      /the copy built into the app, updated date not known/
    );
  });
});

describe('no dash in any text the Scanner shows', () => {
  const DASHES = /[‒–—―]/;
  it('holds for every result, every update outcome and every camera problem', () => {
    const texts: string[] = [];
    const outcomes: (CheckOutcome | null)[] = [
      null,
      { kind: 'added', added: 2, checkedAt: 'x' },
      { kind: 'nothing-new', checkedAt: 'x' },
      { kind: 'waiting', until: 0, reason: 'hourly' },
      { kind: 'waiting', until: 0, reason: 'code' },
      { kind: 'failed', message: 'x' },
    ];
    for (const input of [
      '6472867 245R3',
      '6472000',
      '6999999',
      '5702017595573',
      '5702017000000',
      'hello',
    ]) {
      for (const check of outcomes) {
        const v = view(input, check);
        texts.push(v.title, ...v.lines, v.warning ?? '', v.checkLine ?? '');
        for (const f of v.figures)
          texts.push(f.name, f.series, f.codeLine ?? '', f.sourceLine ?? '');
      }
    }
    texts.push(...Object.values(CAMERA_PROBLEM_TEXT));
    texts.push(tableLine({ series: TABLE, origin: 'device', date: null, problem: null }));
    for (const t of texts) expect(t).not.toMatch(DASHES);
  });
});
