import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ALZA_MEMORY_CAP, ALZA_LISTING_URL, createAlza } from './alza';
import { ALZA_MEMORY_FILE, createFileAlzaMemory } from './alzaFileMemory';

const URL_42143 = 'https://www.alza.hu/jatekok/lego-technic-42143-ferrari-daytona-sp3-d7304039.htm';
const URL_11373 =
  'https://www.alza.hu/jatekok/lego-icons-11373-a-gyuruk-ura-sauron-sisakja-d13234257.htm';

const fixture = (name: string) =>
  fs.readFileSync(fileURLToPath(new URL(`./fixtures/alza/${name}`, import.meta.url)), 'utf8');

describe('createFileAlzaMemory', () => {
  let dir: string;
  let file: string;
  let warnings: string[];
  const warn = (message: string) => warnings.push(message);
  const stored = () => JSON.parse(fs.readFileSync(file, 'utf8'));

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lt-alza-memory-'));
    file = path.join(dir, 'data', ALZA_MEMORY_FILE);
    warnings = [];
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('starts empty with no file, and creates nothing until a page is remembered', () => {
    const memory = createFileAlzaMemory(file, warn);
    expect(memory.get('42143')).toBeNull();
    memory.forget('42143');
    expect(fs.existsSync(file)).toBe(false);
    expect(warnings).toEqual([]);
  });

  it('keeps the page and the shop code per set, and nothing else', () => {
    const memory = createFileAlzaMemory(file, warn);
    memory.remember('42143', `${URL_42143}?utm=1#top`);
    expect(memory.get('42143')).toBe(URL_42143);
    expect(stored()).toEqual({
      version: 1,
      products: { '42143': { url: URL_42143, code: 'LO42143', at: 1 } },
    });
    // the temporary file of the write is gone
    expect(fs.readdirSync(path.dirname(file))).toEqual([ALZA_MEMORY_FILE]);
  });

  it('is read again by a new memory on the same file (a restart)', () => {
    const first = createFileAlzaMemory(file, warn);
    first.remember('42143', URL_42143);
    first.remember('11373', URL_11373);
    const second = createFileAlzaMemory(file, warn);
    expect(second.get('42143')).toBe(URL_42143);
    expect(second.get('11373')).toBe(URL_11373);
    // a later entry is newer than the ones read
    second.remember('76449', 'https://www.alza.hu/lego-harry-potter-76449-d1.htm');
    expect(stored().products['76449'].at).toBeGreaterThan(stored().products['11373'].at);
    expect(warnings).toEqual([]);
  });

  it('forgets a set in the file, and does not write when nothing changed', () => {
    const memory = createFileAlzaMemory(file, warn);
    memory.remember('42143', URL_42143);
    memory.remember('11373', URL_11373);
    memory.forget('42143');
    expect(Object.keys(stored().products)).toEqual(['11373']);
    expect(createFileAlzaMemory(file, warn).get('42143')).toBeNull();
    const before = fs.statSync(file).mtimeMs;
    memory.remember('11373', URL_11373);
    memory.forget('99999');
    expect(fs.statSync(file).mtimeMs).toBe(before);
  });

  it('refuses a page that is not the shop its own and a value that is not a set number', () => {
    const memory = createFileAlzaMemory(file, warn);
    memory.remember('42143', 'https://evil.example/x.htm');
    memory.remember('42143', 'not a url');
    memory.remember('../admin', URL_42143);
    memory.remember('42143-1', URL_42143);
    expect(memory.get('42143')).toBeNull();
    expect(fs.existsSync(file)).toBe(false);
  });

  it('reads a corrupt file as empty, says so once, and writes over it at the next change', () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '{ not json', 'utf8');
    const memory = createFileAlzaMemory(file, warn);
    expect(memory.get('42143')).toBeNull();
    expect(memory.get('11373')).toBeNull();
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('is not readable');
    memory.remember('42143', URL_42143);
    expect(stored().products['42143'].url).toBe(URL_42143);
    expect(warnings).toHaveLength(1);
  });

  it('reads a file of another shape as empty, and keeps only the valid entries of a good one', () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ version: 2, products: {} }), 'utf8');
    expect(createFileAlzaMemory(file, warn).get('42143')).toBeNull();
    expect(warnings).toHaveLength(1);

    warnings.length = 0;
    fs.writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        products: {
          '42143': { url: URL_42143, code: 'LO42143', at: 2 },
          // another host, a code that is not the set's, a key that is not a set number, no object
          '11373': { url: 'https://evil.example/x.htm', code: 'LO11373', at: 1 },
          '76449': { url: URL_11373, code: 'LO11111', at: 3 },
          '../admin': { url: URL_11373, code: 'LO../admin', at: 4 },
          '10497': 'https://www.alza.hu/x-d1.htm',
        },
      }),
      'utf8'
    );
    const memory = createFileAlzaMemory(file, warn);
    expect(memory.get('42143')).toBe(URL_42143);
    for (const set of ['11373', '76449', '../admin', '10497']) expect(memory.get(set)).toBeNull();
    expect(warnings).toEqual([]);
  });

  it('keeps only the newest sets beyond its cap, by the order they were remembered', () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const products: Record<string, unknown> = {};
    // listed from the newest down, so the file's own order says nothing about age
    for (let i = ALZA_MEMORY_CAP + 1; i >= 0; i -= 1)
      products[String(100000 + i)] = {
        url: `https://www.alza.hu/p${i}-d${i}.htm`,
        code: `LO${100000 + i}`,
        at: i + 1,
      };
    fs.writeFileSync(file, JSON.stringify({ version: 1, products }), 'utf8');
    const memory = createFileAlzaMemory(file, warn);
    expect(memory.get('100000')).toBeNull();
    expect(memory.get('100001')).toBeNull();
    expect(memory.get('100002')).not.toBeNull();
    expect(memory.get(String(100000 + ALZA_MEMORY_CAP + 1))).not.toBeNull();
    // one more drops the oldest of the kept
    memory.remember('200000', 'https://www.alza.hu/new-d1.htm');
    expect(memory.get('100002')).toBeNull();
    expect(Object.keys(stored().products)).toHaveLength(ALZA_MEMORY_CAP);
  });

  it('goes on in memory, with one warning, when the file cannot be written', () => {
    // the folder that should hold the file is a file
    const blocker = path.join(dir, 'blocker');
    fs.writeFileSync(blocker, 'x', 'utf8');
    const memory = createFileAlzaMemory(path.join(blocker, ALZA_MEMORY_FILE), warn);
    memory.remember('42143', URL_42143);
    memory.remember('11373', URL_11373);
    expect(memory.get('42143')).toBe(URL_42143);
    expect(memory.get('11373')).toBe(URL_11373);
    // (reading through a file is a "not found" on one system and another error on the next)
    expect(warnings.filter((w) => w.includes('could not be written'))).toHaveLength(1);
  });

  it('lets a restarted reader go straight to the remembered product page', async () => {
    const pages: Record<string, string> = {
      [ALZA_LISTING_URL]: fixture('listing-page-1.html'),
      'https://www.alza.hu/jatekok/lego/18851136-p2.htm': fixture('listing-page-2.html'),
      'https://www.alza.hu/jatekok/lego/18851136-p3.htm': fixture('listing-last.html'),
      [URL_42143]: fixture('product-sale-42143.html'),
    };
    const reader = (asked: string[], at: { now: number }) =>
      createAlza({
        read: async (url) => {
          asked.push(url);
          return pages[url] ?? null;
        },
        sleep: async () => {},
        now: () => at.now,
        ttlMs: 60_000,
        memory: createFileAlzaMemory(file, warn),
      });

    const firstAsked: string[] = [];
    const clock = { now: 1_000 };
    expect(await reader(firstAsked, clock).lookup('42143')).toMatchObject({ price: 125850 });
    expect(firstAsked).toHaveLength(3);

    // the service restarts: a new reader, no index, the same file
    clock.now += 10 * 60 * 60 * 1000;
    const secondAsked: string[] = [];
    expect(await reader(secondAsked, clock).lookup('42143')).toMatchObject({
      price: 125850,
      url: URL_42143,
    });
    expect(secondAsked).toEqual([URL_42143]);
    expect(warnings).toEqual([]);
  });

  it('drops the page from the file when the restarted reader finds another product there', async () => {
    createFileAlzaMemory(file, warn).remember('42143', URL_11373);
    const asked: string[] = [];
    const alza = createAlza({
      read: async (url) => {
        asked.push(url);
        return url === URL_11373 ? fixture('product-sale-11373.html') : null;
      },
      sleep: async () => {},
      now: () => 1_000,
      memory: createFileAlzaMemory(file, warn),
    });
    // the page is another set's, and the listing cannot be read: the lookup fails, no wrong price
    await expect(alza.lookup('42143')).rejects.toThrow('alza.hu could not be read');
    expect(asked[0]).toBe(URL_11373);
    expect(stored().products['42143']).toBeUndefined();
  });
});
