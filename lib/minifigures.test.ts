import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// GET /api/minifigures/:setNumber over saved Brickset pages (lib/fixtures/brickset):
// plain requests go through axios, which is replaced here, so nothing in this
// spec reaches the network.
const pages = vi.hoisted(() => new Map<string, string>());
const gemini = vi.hoisted(() => ({ created: 0, answer: '' }));

vi.mock('axios', () => ({
  default: {
    get: async (url: string) => {
      const html = pages.get(url);
      if (html === undefined) throw new Error(`not in this spec: ${url}`);
      return { data: html };
    },
  },
}));

vi.mock('@google/genai', () => ({
  GoogleGenAI: class {
    constructor() {
      gemini.created += 1;
    }
    models = { generateContent: async () => ({ text: gemini.answer }) };
  },
}));

import { registerApiRoutes, type PriceScraper } from './server-api.js';

const fixture = (name: string) =>
  readFileSync(fileURLToPath(new URL(`./fixtures/brickset/${name}.html`, import.meta.url)), 'utf8');

const SEARCH = (n: string) => `https://brickset.com/sets?query=${n}`;
const IN_SET = (n: string) => `https://brickset.com/minifigs/in-${n}-1`;

function brickset(n: string) {
  pages.set(SEARCH(n), fixture(`search-${n}`));
  pages.set(IN_SET(n), fixture(`minifigs-in-${n}-1`));
}

async function figuresOf(
  path: string,
  scraper?: PriceScraper
): Promise<{ id: string; name: string; image: string | null }[]> {
  const app = express();
  registerApiRoutes(app, { rateLimit: false, ...(scraper ? { scraper } : {}) });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  try {
    const port = (server.address() as AddressInfo).port;
    const res = await fetch(`http://127.0.0.1:${port}${path}`, {
      signal: AbortSignal.timeout(10_000),
    });
    expect(res.status).toBe(200);
    return (await res.json()).figures;
  } finally {
    server.close();
  }
}

beforeEach(() => {
  pages.clear();
  gemini.created = 0;
  gemini.answer = '';
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('GET /api/minifigures/:setNumber', () => {
  it("lists every figure of a released series, not only the first sub-set's", async () => {
    brickset('71052');
    const figures = await figuresOf('/api/minifigures/71052');
    expect(figures).toHaveLength(12);
    expect(figures.map((f) => f.id)).toEqual(
      Array.from({ length: 12 }, (_v, i) => `71052-${i + 1}`)
    );
    expect(figures[0]).toEqual({
      id: '71052-1',
      name: 'Robot T. rex',
      image: 'https://images.brickset.com/sets/images/71052-1.jpg?202603251025',
    });
    expect(figures.map((f) => f.name)).toContain('Unicorn Elf');
  });

  it('reads the same pages through the desktop browser when plain requests fail', async () => {
    const browserPages = new Map([
      [SEARCH('71052'), fixture('search-71052')],
      [IN_SET('71052'), fixture('minifigs-in-71052-1')],
    ]);
    const scraper: PriceScraper = {
      scrapePrice: async () => null,
      fetchPageHtml: async (url) => browserPages.get(url) ?? null,
    };
    const figures = await figuresOf('/api/minifigures/71052', scraper);
    expect(figures).toHaveLength(12);
  });

  it('answers no figures for an announced series Brickset has not listed yet', async () => {
    brickset('71054');
    pages.set(SEARCH('71055'), fixture('search-71055'));
    pages.set(IN_SET('71055'), fixture('minifigs-in-71054-1'));
    expect(await figuresOf('/api/minifigures/71054')).toEqual([]);
    expect(await figuresOf('/api/minifigures/71055')).toEqual([]);
  });

  it('leaves Gemini out of an automatic check, and asks it when the user refreshes', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'not-a-real-key');
    brickset('71054');
    gemini.answer = JSON.stringify({
      figures: [{ id: 'fig1', name: 'Raven Knight', image: null }],
    });

    expect(await figuresOf('/api/minifigures/71054?auto=1')).toEqual([]);
    expect(gemini.created).toBe(0);

    expect(await figuresOf('/api/minifigures/71054')).toEqual([
      { id: 'fig1', name: 'Raven Knight', image: null },
    ]);
    expect(gemini.created).toBeGreaterThan(0);
  });

  it('lists the minifigures in a set that is no series, never the set itself', async () => {
    brickset('75419');
    const figures = await figuresOf('/api/minifigures/75419');
    expect(figures).toHaveLength(6);
    expect(figures[0]).toEqual({
      id: 'sw1473',
      name: '5D6-RA-7 Protocol Droid',
      image: 'https://img.bricklink.com/ItemImage/MN/0/sw1473.png',
    });
    expect(figures.map((f) => f.id)).not.toContain('75419-1');
  });
});
