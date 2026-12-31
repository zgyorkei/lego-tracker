// Builds a.html .. d.html and index.html next to src/. Run: node docs/proposals/lt-settings/src/build.mjs
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { shell } from './kit.mjs';
import a from './a.mjs';
import b from './b.mjs';
import c from './c.mjs';
import d from './d.mjs';
import index, { indexScript } from './index.mjs';

const out = join(dirname(fileURLToPath(import.meta.url)), '..');
const pages = [
  ['a.html', 'A Gear, one page', a],
  ['b.html', 'B Account menu, drill-in', b],
  ['c.html', 'C Status chip, tiles', c],
  ['d.html', 'D Settings sheet', d],
];
for (const [file, title, body] of pages) writeFileSync(join(out, file), shell({ title, current: file, body: body() }));
writeFileSync(join(out, 'index.html'), shell({ title: 'Questions', current: 'index.html', body: index(), script: indexScript }));
console.log('written', pages.map((p) => p[0]).concat('index.html').join(' '));
