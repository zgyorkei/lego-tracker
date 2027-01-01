import express from 'express';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import {
  LE0PARD_DATA_URL,
  LE0PARD_KNOWN_FILES,
  LE0PARD_LIST_URL,
  LITTLEGEX_URL,
  type TableSeries,
} from './minifigCodes';
import { readMinifigSources, type TextGetter } from './minifigSources';
import { registerApiRoutes } from './server-api';

// LT.SCANNER.MAKE: GET /api/minifig-codes/sources reads the two trusted sources on GitHub (stored copies here, never
// the live sources) and answers the codes both list for the same figure.

const S30 = {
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
        { code: '6650001', factory: 'R', year: '6' },
      ],
    },
    { slug: 's30_elf', name: 'Spring Elf', identifiers: [{ code: '6652345', factory: 'S' }] },
  ],
};
const SERIES_JS = `window.SERIES = [
  { key: "s30", name: "Series 30", set: "71054", figures: [
    { id: "s30-1", name: "Cyber Samurai", codes: ["6652344"] },
    { id: "s30-2", name: "Spring Elf", codes: ["6652399"] },
  ] },
];`;

function fakeGitHub(over: Record<string, { status: number; text: string } | Error> = {}) {
  const calls: string[] = [];
  const pages: Record<string, { status: number; text: string } | Error> = {
    [LE0PARD_LIST_URL]: {
      status: 200,
      text: JSON.stringify([
        { name: 'series-30.json' },
        { name: '../x.json' },
        { name: 'README.md' },
      ]),
    },
    [LE0PARD_DATA_URL + 'series-30.json']: { status: 200, text: JSON.stringify(S30) },
    [LITTLEGEX_URL]: { status: 200, text: SERIES_JS },
    ...over,
  };
  const get: TextGetter = async (url) => {
    calls.push(url);
    const page = pages[url];
    if (page instanceof Error) throw page;
    return page ?? { status: 404, text: '' };
  };
  return { get, calls };
}

describe('reading the sources', () => {
  it("reads le0pard's listed files (checked names only) and littleGex's list", async () => {
    const gh = fakeGitHub();
    const read = await readMinifigSources(gh.get, '2027-01-01T10:00:00.000Z');
    expect(gh.calls).toEqual([
      LE0PARD_LIST_URL,
      LE0PARD_DATA_URL + 'series-30.json',
      LITTLEGEX_URL,
    ]);
    expect(read.le0pard.map((s) => s.id)).toEqual(['series-30']);
    expect(read.littleGex.map((s) => s.key)).toEqual(['s30']);
    expect(read.problems).toEqual([]);
  });

  it('falls back to the known file list when the listing cannot be read, and names what failed', async () => {
    const gh = fakeGitHub({ [LE0PARD_LIST_URL]: { status: 403, text: 'rate limited' } });
    const read = await readMinifigSources(gh.get, 'now');
    expect(gh.calls.filter((u) => u.startsWith(LE0PARD_DATA_URL))).toHaveLength(
      LE0PARD_KNOWN_FILES.length
    );
    expect(read.le0pard.map((s) => s.id)).toEqual(['series-30']);
    expect(read.problems[0]).toBe('le0pard listing: 403');
    expect(read.problems).toContain('le0pard series-25.json: 404');
  });

  it('keeps going when one source throws', async () => {
    const read = await readMinifigSources(
      fakeGitHub({ [LITTLEGEX_URL]: new Error('timeout') }).get,
      'now'
    );
    expect(read.le0pard).toHaveLength(1);
    expect(read.littleGex).toEqual([]);
    expect(read.problems).toEqual(['littleGex: timeout']);
  });
});

describe('GET /api/minifig-codes/sources', () => {
  async function withServer(get: TextGetter, run: (base: string) => Promise<void>) {
    const app = express();
    registerApiRoutes(app, { rateLimit: false, minifigSourcesGetter: get });
    const server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    try {
      await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    } finally {
      server.close();
    }
  }

  it('answers only the codes both sources list for the same figure, and reads GitHub once for two calls', async () => {
    const gh = fakeGitHub();
    await withServer(gh.get, async (base) => {
      const res = await fetch(`${base}/api/minifig-codes/sources`);
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('private, max-age=600');
      const body = (await res.json()) as { checkedAt: string; series: TableSeries[] };
      expect(Number.isNaN(Date.parse(body.checkedAt))).toBe(false);
      expect(body.series).toHaveLength(1);
      expect(body.series[0].set).toBe('71054');
      expect(body.series[0].figures.map((f) => [f.name, f.codes.map((c) => c.code)])).toEqual([
        ['Cyber Samurai', ['6652344']],
      ]);
      expect(body.series[0].figures[0].codes[0].sources).toEqual(['le0pard', 'littleGex']);
      await fetch(`${base}/api/minifig-codes/sources`);
      expect(gh.calls.filter((u) => u === LITTLEGEX_URL)).toHaveLength(1);
    });
  });

  it('answers 502 unless both sources were read, and does not ask again at once', async () => {
    const gh = fakeGitHub({ [LITTLEGEX_URL]: { status: 503, text: '' } });
    await withServer(gh.get, async (base) => {
      const res = await fetch(`${base}/api/minifig-codes/sources`);
      expect(res.status).toBe(502);
      expect(res.headers.get('cache-control')).toBe('no-store');
      const body = (await res.json()) as { error: string; problems: string[] };
      expect(body.error).toBe('The code sources could not both be read');
      expect(body.problems).toEqual(['littleGex: 503']);
      expect((await fetch(`${base}/api/minifig-codes/sources`)).status).toBe(502);
      expect(gh.calls.filter((u) => u === LITTLEGEX_URL)).toHaveLength(1);
    });
  });
});
