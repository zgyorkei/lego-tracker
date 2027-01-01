import { describe, expect, it } from 'vitest';
import seedFile from './minifig-codes-seed.json';
import {
  addNewCodes,
  combineSources,
  isSeriesFileName,
  littleGexToJson,
  lookupScan,
  MAX_CODES_PER_FIGURE,
  parseLe0pardFile,
  parseLittleGex,
  readScan,
  sameFigureName,
  seriesIdOfLittleGex,
  tableDate,
  toTableSeries,
  type LittleGexSeries,
  type TableSeries,
} from './minifigCodes';

// LT.SCANNER.MAKE: the box code to figure lookup, from docs/reports/minifig-scanner-research.md sections 3 and 9.

const NOW = '2027-01-01T10:00:00.000Z';

function series(
  id: string,
  figures: TableSeries['figures'],
  extra: Partial<TableSeries> = {}
): TableSeries {
  return {
    id,
    name: id,
    set: null,
    year: null,
    figures,
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...extra,
  };
}
const fig = (
  slug: string,
  name: string,
  codes: [string, 'S' | 'R' | null][],
  image: string | null = null
) => ({
  slug,
  name,
  image,
  codes: codes.map(([code, factory]) => ({
    code,
    factory,
    year: null,
    sources: ['le0pard' as const],
  })),
});

const TABLE: TableSeries[] = [
  series('series-25', [
    fig('s25_sprinter', 'Sprinter', [
      ['6472867', 'S'],
      ['6471966', 'R'],
    ]),
    fig('s25_goatherd', 'Goatherd', [['6472860', 'S']]),
  ]),
  series('series-29', [
    fig('s29_a', 'Figure A', [['6512001', 'S']]),
    fig('s29_b', 'Figure B', [['6512001', 'S']]),
  ]),
];

describe('reading what the camera or the user gave', () => {
  it('reads the large Data Matrix: the first seven-digit field is the figure, the 4th character of the 5 the factory', () => {
    expect(readScan('6472867 245S3 13916839 000341')).toEqual({
      kind: 'figure-code',
      code: '6472867',
      factory: 'S',
      production: '245S3',
      raw: '6472867 245S3 13916839 000341',
    });
    const us = readScan('6471966 245R3 13916839 000341');
    expect(us.kind === 'figure-code' && us.factory).toBe('R');
  });

  it('reads group separators and other control characters as spaces', () => {
    const read = readScan('\u001d6472867\u001d245S3\u001d13916839');
    expect(read).toMatchObject({ kind: 'figure-code', code: '6472867', factory: 'S' });
  });

  it('reads a typed code with or without the factory letter', () => {
    expect(readScan('6652344')).toMatchObject({
      kind: 'figure-code',
      code: '6652344',
      factory: null,
    });
    expect(readScan('6652344S')).toMatchObject({
      kind: 'figure-code',
      code: '6652344',
      factory: 'S',
    });
    expect(readScan(' 6652344 r ')).toMatchObject({
      kind: 'figure-code',
      code: '6652344',
      factory: 'R',
    });
  });

  it('reads 8, 12 or 13 digits alone as a product barcode, never a figure', () => {
    expect(readScan('5702017595573')).toEqual({
      kind: 'product-barcode',
      barcode: '5702017595573',
      raw: '5702017595573',
    });
    expect(readScan('673419391900').kind).toBe('product-barcode');
    expect(readScan('12345678').kind).toBe('product-barcode');
  });

  it('calls anything else unknown', () => {
    for (const input of [
      '',
      '   ',
      'hello',
      '123456',
      '12345678901',
      'https://lego.com/6652344x',
    ]) {
      expect(readScan(input).kind).toBe('unknown');
    }
  });
});

describe('looking a code up', () => {
  it('names the one figure a code belongs to, and the same figure from either factory', () => {
    const eu = lookupScan(TABLE, readScan('6472867 245S3'));
    expect(eu.kind).toBe('figure');
    if (eu.kind !== 'figure') return;
    expect(eu.match.figure.name).toBe('Sprinter');
    expect(eu.match.series.id).toBe('series-25');
    expect(eu.factoryMismatch).toBe(false);
    const us = lookupScan(TABLE, readScan('6471966 245R3'));
    expect(us.kind === 'figure' && us.match.figure.slug).toBe('s25_sprinter');
  });

  it('marks a box whose factory differs from the one the table lists', () => {
    const odd = lookupScan(TABLE, readScan('6472867 245R3'));
    expect(odd.kind === 'figure' && odd.factoryMismatch).toBe(true);
    // a typed code with no letter is never a mismatch
    const typed = lookupScan(TABLE, readScan('6472867'));
    expect(typed.kind === 'figure' && typed.factoryMismatch).toBe(false);
  });

  it('shows the candidates when two figures hold the number, never one guess', () => {
    const out = lookupScan(TABLE, readScan('6512001'));
    expect(out.kind).toBe('candidates');
    if (out.kind !== 'candidates') return;
    expect(out.matches.map((m) => m.figure.name)).toEqual(['Figure A', 'Figure B']);
  });

  it('counts one figure listed in two places as one answer', () => {
    const twice = [...TABLE, series('series-25-again', [])];
    twice[2] = { ...TABLE[0], id: 'series-25' };
    expect(lookupScan(twice, readScan('6472860')).kind).toBe('figure');
  });

  it('says a figure code is not in the table, a barcode names the series, and other codes are unrecognised', () => {
    expect(lookupScan(TABLE, readScan('6999999')).kind).toBe('not-in-table');
    const bar = lookupScan(TABLE, readScan('5702017595573'));
    expect(bar.kind === 'series' && bar.series.id).toBe('series-25');
    expect(lookupScan(TABLE, readScan('5702017000000')).kind).toBe('unknown-barcode');
    // a series barcode whose series the table does not hold is not a guess either
    expect(lookupScan(TABLE, readScan('673419424295')).kind).toBe('series');
    expect(lookupScan([TABLE[0]], readScan('673419424295')).kind).toBe('unknown-barcode');
    expect(lookupScan(TABLE, readScan('hello')).kind).toBe('unrecognised');
  });
});

describe('the seed (lib/minifig-codes-seed.json)', () => {
  const seed = seedFile as { fetchedAt: string; series: unknown[] };
  const table = seed.series
    .map((s) => toTableSeries((s as { id: string }).id, s))
    .filter((s): s is TableSeries => s != null);

  it('reads back whole, series by series', () => {
    expect(table).toHaveLength(seed.series.length);
    expect(table.length).toBeGreaterThanOrEqual(11);
    for (const s of table) expect(s.figures.length).toBeGreaterThan(0);
  });

  it("holds the report's checked pair: Sprinter of Series 25 is 6472867 (S) and 6471966 (R)", () => {
    for (const [code, factory] of [
      ['6472867', 'S'],
      ['6471966', 'R'],
    ] as const) {
      const out = lookupScan(table, readScan(code));
      expect(out.kind).toBe('figure');
      if (out.kind !== 'figure') return;
      expect(out.match.figure.name).toBe('Sprinter');
      expect(out.match.series.id).toBe('series-25');
      expect(out.match.code.factory).toBe(factory);
    }
  });

  it('names Cyber Samurai of Series 30 for 6652344, listed by both sources', () => {
    const out = lookupScan(table, readScan('6652344 S'));
    expect(out.kind).toBe('figure');
    if (out.kind !== 'figure') return;
    expect(out.match.figure.name).toBe('Cyber Samurai');
    expect(out.match.code.sources).toEqual(['le0pard', 'littleGex']);
  });

  it('keeps pictures on the source repository only, over https', () => {
    for (const s of table) {
      for (const f of s.figures) {
        if (f.image)
          expect(
            f.image.startsWith('https://raw.githubusercontent.com/le0pard/lego-scanner/')
          ).toBe(true);
      }
    }
  });
});

describe("le0pard's series files", () => {
  const file = {
    series: 'series-30',
    displayName: 'Series 30',
    releaseYear: 2026,
    minifigures: [
      {
        slug: 's30_cyber',
        name: 'Cyber Samurai',
        imagePath: '/assets/minifigures/series-30/cyber-samurai.jpg',
        identifiers: [
          { code: '6652344', factory: 'S', year: '6' },
          { code: 6652999, factory: 'R' },
          { code: '6652344', factory: 'S' },
          { code: '123', factory: 'S' },
        ],
      },
      {
        slug: 's30_bad_image',
        name: 'Spring Elf',
        imagePath: 'https://evil.example/x.jpg',
        identifiers: [],
      },
      { name: '' },
    ],
  };

  it('reads the series, its figures and their codes, dropping repeats and malformed codes', () => {
    const s = parseLe0pardFile(file, NOW);
    expect(s).not.toBeNull();
    if (!s) return;
    expect(s).toMatchObject({ id: 'series-30', name: 'Series 30', year: 2026, updatedAt: NOW });
    expect(s.figures.map((f) => f.name)).toEqual(['Cyber Samurai', 'Spring Elf']);
    expect(s.figures[0].codes).toEqual([
      { code: '6652344', factory: 'S', year: '6', sources: ['le0pard'] },
      { code: '6652999', factory: 'R', year: null, sources: ['le0pard'] },
    ]);
    expect(s.figures[0].image).toBe(
      'https://raw.githubusercontent.com/le0pard/lego-scanner/main/src/lib/assets/minifigures/series-30/cyber-samurai.jpg'
    );
    // a picture that is not under the repository's assets is dropped
    expect(s.figures[1].image).toBeNull();
  });

  it('refuses what is not a series file', () => {
    expect(parseLe0pardFile(null, NOW)).toBeNull();
    expect(parseLe0pardFile({ series: '../x', minifigures: [] }, NOW)).toBeNull();
    expect(parseLe0pardFile({ series: 'series-1', minifigures: [] }, NOW)).toBeNull();
  });

  it('builds a URL only from a plain file name', () => {
    expect(isSeriesFileName('series-30.json')).toBe(true);
    expect(isSeriesFileName('../secrets.json')).toBe(false);
    expect(isSeriesFileName('series-30.js')).toBe(false);
    expect(isSeriesFileName('Series 30.json')).toBe(false);
  });
});

describe("littleGex's series.js", () => {
  const SOURCE = `// Minifigure box codes, one entry per series.
/* a block comment */
window.SERIES = [
  {
    key: "s30",
    name: "Series 30",
    set: "71054",
    source: 'ColleX code guide, it\\'s "checked"',
    checked: "2026-12-27",
    figures: [
      { id: "s30-1",  name: "Cyber Samurai", extra: "", codes: ["6652344", "6652344", "12"] },
      { id: "s30-2",  name: "Spring Elf",    extra: "", codes: ["6652345",], },
      { id: "s30-3",  name: "No codes yet",  extra: "", codes: [] },
    ],
  },
  { key: "dnd", name: "D&D", set: null, figures: [ { id: "d1", name: "Dwarf Barbarian", codes: ["6502839"] } ] },
];
console.log("ignored");`;

  it('turns the JavaScript list into JSON without running it', () => {
    const json = JSON.parse(littleGexToJson(SOURCE)) as unknown[];
    expect(json).toHaveLength(2);
  });

  it('reads each series with its figures, keeping only seven-digit codes once', () => {
    const out = parseLittleGex(SOURCE);
    expect(out.map((s) => s.key)).toEqual(['s30', 'dnd']);
    expect(out[0]).toEqual({
      key: 's30',
      name: 'Series 30',
      set: '71054',
      figures: [
        { id: 's30-1', name: 'Cyber Samurai', codes: ['6652344'] },
        { id: 's30-2', name: 'Spring Elf', codes: ['6652345'] },
      ],
    });
    expect(out[1].set).toBeNull();
  });

  it('refuses a file with code in the data, rather than guess', () => {
    expect(() => littleGexToJson('window.SERIES = [ { key: makeKey() } ];')).toThrow(
      /where data was expected/
    );
    expect(() => littleGexToJson('window.SERIES = [ { key: "a" + "b" } ];')).toThrow(
      /where data was expected/
    );
    expect(() => littleGexToJson('window.SERIES = [ { key: `s30` } ];')).toThrow(
      /where data was expected/
    );
    expect(() => littleGexToJson('const x = 1;')).toThrow(/no SERIES list/);
    expect(() => littleGexToJson('window.SERIES = [ { key: "s30" ')).toThrow(/ends inside/);
    expect(() => littleGexToJson('window.SERIES = [ "open ]')).toThrow(/unclosed string/);
  });

  it("maps littleGex's short keys to le0pard's series ids", () => {
    expect(seriesIdOfLittleGex('s30')).toBe('series-30');
    expect(seriesIdOfLittleGex('S25')).toBe('series-25');
    expect(seriesIdOfLittleGex('dnd')).toBe('dungeons-and-dragons');
    expect(seriesIdOfLittleGex('shrek')).toBe('shrek-series');
    expect(seriesIdOfLittleGex('f1 cars!')).toBe('lg-f1cars');
  });
});

describe('combining the two sources', () => {
  const le0pard = [
    series('series-30', [
      fig('cyber', 'Cyber Samurai', [
        ['6652344', 'S'],
        ['6650001', 'R'],
      ]),
      fig('elf', 'Spring Elf', [['6652345', 'S']]),
      fig('crab', 'Kaiju Crab Monster', [['6652350', 'S']]),
    ]),
    series('series-99', [fig('x', 'Nobody Else Lists Me', [['6999001', 'S']])]),
  ];
  const littleGex: LittleGexSeries[] = [
    {
      key: 's30',
      name: 'Series 30',
      set: '71054',
      figures: [
        { id: 's30-1', name: 'Cyber  samurai', codes: ['6652344'] },
        { id: 's30-2', name: 'Spring Elf', codes: ['6652399'] },
        { id: 's30-7', name: 'Kaiju Crab', codes: ['6652350'] },
      ],
    },
  ];

  it('keeps every le0pard code for the seed, marking the ones littleGex lists for the same figure', () => {
    const all = combineSources(le0pard, littleGex, 'all');
    expect(all.map((s) => s.id)).toEqual(['series-30', 'series-99']);
    const s30 = all[0];
    expect(s30.set).toBe('71054');
    expect(s30.figures[0].codes.map((c) => [c.code, c.sources.length])).toEqual([
      ['6652344', 2],
      ['6650001', 1],
    ]);
    // littleGex lists another code for Spring Elf: not an agreement
    expect(s30.figures[1].codes[0].sources).toEqual(['le0pard']);
    // "Kaiju Crab" and "Kaiju Crab Monster" are one figure
    expect(s30.figures[2].codes[0].sources).toEqual(['le0pard', 'littleGex']);
  });

  it('keeps only the codes both agree on for the automatic update', () => {
    const agreed = combineSources(le0pard, littleGex, 'agreed');
    expect(agreed.map((s) => s.id)).toEqual(['series-30']);
    expect(agreed[0].figures.map((f) => [f.name, f.codes.map((c) => c.code)])).toEqual([
      ['Cyber Samurai', ['6652344']],
      ['Kaiju Crab Monster', ['6652350']],
    ]);
  });

  it('tells figure names apart only by their letters and digits', () => {
    expect(sameFigureName('Robot T. rex', 'robot t rex')).toBe(true);
    expect(sameFigureName('Zoé', 'Zoe')).toBe(true);
    expect(sameFigureName('Elf', 'Spring Elf')).toBe(false);
    expect(sameFigureName('', '')).toBe(false);
  });
});

describe('adding new codes to a table', () => {
  const held = [
    series('series-25', [
      fig('s25_sprinter', 'Sprinter', [['6472867', 'S']]),
      fig('s25_goatherd', 'Goatherd', [['6472860', 'S']]),
    ]),
  ];

  it('adds a new series, a new figure, a new code and a second source, and lists the series to write', () => {
    const incoming = [
      series('series-25', [
        {
          ...fig('s25_sprinter', 'Sprinter', [
            ['6472867', 'S'],
            ['6471966', 'R'],
          ]),
          image: 'https://raw.githubusercontent.com/le0pard/lego-scanner/main/src/lib/assets/x.jpg',
        },
        fig('s25_new', 'New Figure', [['6472999', 'S']]),
      ]),
      series('series-31', [fig('s31_a', 'First', [['6700001', 'S']])]),
    ];
    incoming[0].figures[0].codes[0].sources = ['le0pard', 'littleGex'];
    const out = addNewCodes(held, incoming, NOW);
    expect(out.added).toBe(3);
    expect(out.changed.map((s) => s.id)).toEqual(['series-25', 'series-31']);
    const s25 = out.table[0];
    expect(s25.updatedAt).toBe(NOW);
    expect(s25.figures.map((f) => f.slug)).toEqual(['s25_sprinter', 's25_goatherd', 's25_new']);
    expect(s25.figures[0].codes.map((c) => [c.code, c.sources])).toEqual([
      ['6472867', ['le0pard', 'littleGex']],
      ['6471966', ['le0pard']],
    ]);
    expect(s25.figures[0].image).toContain('x.jpg');
    expect(out.table[1].updatedAt).toBe(NOW);
    expect(tableDate(out.table)).toBe(NOW);
  });

  it('never removes or renames what the table holds, and writes nothing when nothing is new', () => {
    const out = addNewCodes(
      held,
      [series('series-25', [fig('s25_sprinter', 'Sprinter (renamed)', [])])],
      NOW
    );
    expect(out.changed).toEqual([]);
    expect(out.added).toBe(0);
    expect(out.table[0].figures.map((f) => f.name)).toEqual(['Sprinter', 'Goatherd']);
    expect(out.table[0].figures[0].codes).toHaveLength(1);
    // the held table is not changed in place
    expect(held[0].figures).toHaveLength(2);
    expect(held[0].updatedAt).not.toBe(NOW);
  });

  it('adds no code to a figure that holds as many as the rules allow', () => {
    const full = Array.from(
      { length: MAX_CODES_PER_FIGURE },
      (_, i) => [String(6400000 + i), 'S'] as [string, 'S']
    );
    const out = addNewCodes(
      [series('series-x', [fig('a', 'A', full)])],
      [series('series-x', [fig('a', 'A', [['6499999', 'S']])])],
      NOW
    );
    expect(out.table[0].figures[0].codes).toHaveLength(MAX_CODES_PER_FIGURE);
    expect(out.added).toBe(0);
    expect(out.changed).toEqual([]);
  });
});

describe('reading a stored series back', () => {
  it('checks every field and drops what is malformed', () => {
    const s = toTableSeries('series-25', {
      name: 'Series 25',
      set: '71045',
      year: 2024,
      updatedAt: NOW,
      figures: [
        {
          slug: 'a',
          name: 'A',
          image: 'http://insecure.example/a.jpg',
          codes: [
            { code: '6472867', factory: 'S', sources: ['le0pard', 'littleGex', 'other'] },
            { code: 6472868, factory: 'S' },
            { code: '6472869', factory: 'X', sources: [] },
          ],
        },
        { slug: '', name: 'No slug' },
      ],
    });
    expect(s).toEqual({
      id: 'series-25',
      name: 'Series 25',
      set: '71045',
      year: 2024,
      updatedAt: NOW,
      figures: [
        {
          slug: 'a',
          name: 'A',
          image: null,
          codes: [
            { code: '6472867', factory: 'S', year: null, sources: ['le0pard', 'littleGex'] },
            { code: '6472869', factory: null, year: null, sources: ['le0pard'] },
          ],
        },
      ],
    });
    expect(toTableSeries('x', null)).toBeNull();
    expect(toTableSeries('x', { name: 'X' })).toBeNull();
  });
});
