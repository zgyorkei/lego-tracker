// Builds the five self-contained pages of this proposal from the templates in this folder:
// each template's /*COMMON_CSS*/, /*COMMON_JS*/, <!--NAV--> and <!--FOOT--> are filled, and
// the result is written one folder up. Run it with: node docs/proposals/themes-deals/src/build.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, '..');
const css = readFileSync(join(here, 'common.css'), 'utf8');
const js = readFileSync(join(here, 'common.js'), 'utf8');

const pages = [
  { tpl: 'a.tpl.html', file: 'a-chips-deals-view.html', tag: 'A', label: 'A Chips + Deals view' },
  { tpl: 'b.tpl.html', file: 'b-sidebar-fourth-tab.html', tag: 'B', label: 'B Sidebar + 4th tab' },
  { tpl: 'c.tpl.html', file: 'c-dropdown-table.html', tag: 'C', label: 'C Dropdown + table' },
  { tpl: 'd.tpl.html', file: 'd-shelf-tiles.html', tag: 'D', label: 'D Shelf tiles' },
  { tpl: 'questions.tpl.html', file: 'questions.html', tag: 'Q', label: 'Questions and your answers' },
];

const nav = (current) =>
  '<nav class="nav"><span>Brick Tracker: product line filter and Deals tab</span>' +
  pages.map((p) => '<a href="' + p.file + '" class="' + (p.tag === 'Q' ? 'qs ' : '') + (p.file === current ? 'here' : '') + '">' + p.label + '</a>').join('') +
  '</nav>';
const foot = (current) =>
  current === 'questions.html'
    ? ''
    : '<section class="panel"><h2>Next</h2><p>Look at the other three, then give your pick and answer the open questions on <a href="questions.html"><b>the questions page</b></a>. It returns your choice with every comment.</p></section>';

for (const p of pages) {
  let html = readFileSync(join(here, p.tpl), 'utf8');
  html = html.replace('/*COMMON_CSS*/', () => css).replace('/*COMMON_JS*/', () => js).replace('<!--NAV-->', () => nav(p.file)).replace('<!--FOOT-->', () => foot(p.file));
  if (/\u{2014}|\u{2013}/u.test(html)) throw new Error(p.file + ' holds an em or en dash');
  writeFileSync(join(out, p.file), html);
  console.log('wrote', p.file, html.length);
}
