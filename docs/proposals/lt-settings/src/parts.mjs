// The sections every choice page shares: the headline panel, the "what stays, what moves" table, the
// top bar before and after, the figures, and the pros, cons and build notes.
import { strip, TODAY_PHONE, TODAY_PC, ico, bottomBar } from './kit.mjs';

/** A pane that is not the sets list: `inner` goes in the scroller; on the phone the bottom filter bar stays (no cell lit) unless `bar` is false. */
export const subPane = (name, inner, { phone = false, bar = true } = {}) =>
  `<div class="pane" data-pane="${name}"><div class="scroll">${inner}</div>${phone && bar ? bottomBar(null, 'main') : ''}</div>`;

/** The Account block: who is signed in, and Sign out. */
export const acctBlock = () =>
  `<div class="acct"><span class="avatar">Z</span><span class="who">Zoltan<small>Signed in with Google</small></span><button type="button" class="btn red">${ico('out', 15)} Sign out</button></div>`;

export const head = ({ letter, title, lead, reach }) =>
  `<section class="panel"><h1><span class="ab">${letter}</span> ${title}</h1><p>${lead}</p>${reach}</section>`;

/** rows: [item, phone, pc, moved?] */
export const moveTable = (rows) =>
  `<section class="panel"><h2>What stays in the top bar, what moves</h2><table class="mv"><thead><tr><th>Item</th><th>Phone</th><th>PC (Chrome app, desktop layout)</th></tr></thead><tbody>${rows
    .map(([a, b, c, mv]) => `<tr${mv ? ' class="mvd"' : ''}><td>${a}</td><td>${b}</td><td>${c}</td></tr>`)
    .join('')}</tbody></table><p style="font-size:12px;color:#6b7280">Shaded rows leave the top bar. The deal percentage and Sign out are named in their own rows.</p></section>`;

export const beforeAfter = (phoneAfter, pcAfter) =>
  `<section class="panel"><h2>The top bar, before and after</h2><div class="pairs"><div><figcaption><span class="tag-b">Today</span>Phone: eight things in one row, the data select cut short</figcaption>${strip(TODAY_PHONE, true)}</div><div><figcaption><span class="tag-b tag-a">This choice</span>Phone</figcaption>${strip(phoneAfter, true)}</div></div><figcaption><span class="tag-b">Today</span>PC (Chrome app, a full-width window)</figcaption>${strip(TODAY_PC, false)}<figcaption><span class="tag-b tag-a">This choice</span>PC</figcaption>${strip(pcAfter, false)}</section>`;

export const figures = ({ phone, pc, phoneCap, pcCap }) =>
  `<section class="panel"><h2>The screens (they work: tap and try)</h2><figure><figcaption>${phoneCap}</figcaption>${phone}</figure><figure style="margin-bottom:6px"><figcaption>${pcCap}</figcaption>${pc}</figure></section>`;

export const proscons = ({ pros, cons, notes }) =>
  `<section class="panel two"><div><h2>For it</h2><ul class="pros">${pros.map((x) => `<li>${x}</li>`).join('')}</ul></div><div><h2>Against it</h2><ul class="cons">${cons.map((x) => `<li>${x}</li>`).join('')}</ul></div></section><section class="panel"><h2>How it would sit in the code (nothing is built in this item)</h2><ul>${notes.map((x) => `<li>${x}</li>`).join('')}</ul><p>Questions about this choice and the others are on <a href="index.html">the questions page</a>.</p></section>`;
