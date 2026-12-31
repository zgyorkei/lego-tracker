// Choice C: "Status chip, tiles". One chip (green dot, currency, data source) replaces the selects and is
// the way in. The page opens on a status banner, then tiles: data source as three big radio cards, currency
// as a chip grid, the deal percentage, and the price sources as a read-only table with an Edit button that
// opens an editor over the page.
import { ico, hdr, mainPane, phoneFrame, pcFrame, dataCards, curChips, stepper, dealText, srcIntro, srcCards, addReset, statusDl, SOURCES, KIND_TEXT } from './kit.mjs';
import { head, moveTable, beforeAfter, figures, proscons, subPane } from './parts.mjs';

const PH_BAR = (a, m) => ['search', 'mag', 'deals', 'bell', ['chip', a, m]];
const PC_BAR = (a, m) => ['search', ['chip', a, m], 'mag', 'deals', 'bell', 'out'];

const banner = () =>
  `<div class="stat"><i class="okdot"></i><span><b>Connected to Firebase.</b> 64 sets, prices refreshed today 04:00. Prices show in <b data-echo="cur">HUF</b>, data source <b data-echo="data">Auto</b>.</span></div>`;
const tData = () => `<section class="sc" data-sec="data"><h3>${ico('db', 18)} Data source</h3><p>Where your sets come from on this device.</p>${dataCards()}</section>`;
const tCur = () => `<section class="sc" data-sec="cur"><h3>${ico('money', 18)} Display currency</h3><p>Every price shows in this currency.</p>${curChips()}</section>`;
const tDeal = () => `<section class="sc" data-sec="deal"><h3>${ico('pct', 18)} Deal percentage</h3><p>${dealText()}</p>${stepper()}</section>`;
const tAbout = () => `<section class="sc" data-sec="about"><h3>${ico('info', 18)} About this copy</h3>${statusDl()}</section>`;

const tSrcPhone = () =>
  `<section class="sc" data-sec="src"><h3>${ico('bag', 18)} Price sources <span class="tg">7 of 15</span></h3><div style="margin:6px 0 10px;border:2px solid #000;border-radius:10px;overflow:hidden">${SOURCES.map((s) => `<div class="lrow"><i class="dotc" style="background:${s.color}"></i><span class="t2">${s.name}</span><span class="v">${s.cur}</span></div>`).join('')}</div><button type="button" class="btn go wide" data-show="srced">${ico('bag', 15)} Edit price sources</button></section>`;
const tSrcPc = () =>
  `<section class="sc" data-sec="src"><h3>${ico('bag', 18)} Price sources <span class="tg">7 of 15</span><span class="sp" style="flex:1"></span><button type="button" class="btn go mini" data-show="srced">${ico('bag', 14)} Edit price sources</button></h3><div class="tbl"><table class="tb"><thead><tr><th>Source</th><th>URL template</th><th>Currency</th><th>How it is read</th></tr></thead><tbody>${SOURCES.map((s) => `<tr><td><i class="dotc" style="background:${s.color};vertical-align:-2px;margin-right:6px"></i><b>${s.name}</b></td><td><div class="url">${s.url}</div></td><td>${s.cur}</td><td>${KIND_TEXT[s.kind]}</td></tr>`).join('')}</tbody></table></div></section>`;

const editor = (phone) => {
  const inner = `<div class="sheetx"><h4>Price sources</h4><button type="button" class="xb" data-hide="srced" aria-label="Close">${ico('x', 22)}</button></div><p class="lead">${srcIntro(phone)}</p>${srcCards(phone)}${addReset(phone)}<div class="donebar" style="${phone ? '' : 'bottom:-18px;margin:12px -18px -18px'}"><button type="button" class="btn wide" data-hide="srced">Cancel</button><button type="button" class="btn go wide" data-hide="srced">Save sources</button></div>`;
  return `<div class="ov" data-ov="srced"><div class="scrim" data-hide="srced"></div>${phone ? `<div class="sheet full">${inner}</div>` : `<div class="dlg" style="width:min(720px,94%)">${inner}</div>`}</div>`;
};

const phonePanes =
  mainPane('main', PH_BAR('data-go="set"', 'hl'), true, '', true) +
  subPane(
    'set',
    `${hdr(PH_BAR('data-go="main"', 'on'), true)}<div class="pg wb"><div class="ptitle"><button type="button" class="backl" data-go="main">${ico('left', 14)} Sets</button><h2>Settings</h2></div>${banner()}${tData()}${tCur()}${tDeal()}${tSrcPhone()}${tAbout()}<section class="sc"><h3>${ico('user', 18)} Account</h3><button type="button" class="btn red wide">${ico('out', 15)} Sign out (Zoltan)</button></section></div>`,
    { phone: true },
  ) +
  editor(true);

const pcPanes =
  mainPane('main', PC_BAR('data-go="set"', 'hl'), false, '', true) +
  subPane('set', `${hdr(PC_BAR('data-go="main"', 'on'), false)}<div class="pg" style="max-width:1120px"><div class="ptitle"><button type="button" class="backl" data-go="main">${ico('left', 14)} Sets</button><h2>Settings</h2></div>${banner()}<div class="g3">${tData()}${tCur()}${tDeal()}</div>${tSrcPc()}${tAbout()}</div>`) +
  editor(false);

export default () =>
  head({
    letter: 'C',
    title: 'Status chip, tiles',
    lead: 'The two selects become one chip that shows the state at a glance (a green dot, the currency, and on the PC the data source) and is also the way in. Settings opens on a status banner, then a board of tiles. Choices are big and visible (three radio cards, a grid of currency chips); the price sources are shown read-only as a table, and an Edit button opens the editor over the page, so nothing is changed by an accidental tap.',
    reach: '<p><b>Phone:</b> tap the chip (dot and currency) in the top bar. <b>PC:</b> the chip beside the search field; Sign out keeps its place in the header with the name. The price source editor is a full-height sheet on the phone and a dialog on the PC.</p>',
  }) +
  moveTable([
    ['Display currency', 'Moves into the chip (shown) and the Currency tile (chosen)', 'Same', true],
    ['Data source select', 'Moves to the Data source tile; the chip tells the state', 'Moves; the chip says Firebase', true],
    ['Sources button and modal', 'Moves: a read-only list with Edit price sources, the editor opens as a sheet', 'A table with Edit price sources, the editor is a dialog', true],
    ['Deal percentage', 'A tile in Settings; the Deals view keeps its stepper too', 'Same', false],
    ['Sign out', 'Moves to the foot of the Settings page', 'Stays in the header with the name', false],
    ['Magazines, Deals, bell, search', 'Stay (icons)', 'Stay'],
    ['Chip (new)', 'Last in the bar', 'After the search field'],
    ['Looks palette button', 'Unchanged', 'Unchanged'],
  ]) +
  beforeAfter(PH_BAR('', 'hl'), PC_BAR('', 'hl')) +
  figures({
    phone: phoneFrame('cph', phonePanes),
    pc: pcFrame('cpc', pcPanes),
    phoneCap: 'Phone: <em>tap the chip</em>, change the currency (the chip follows), Edit price sources',
    pcCap: 'PC (Chrome app, desktop layout): <em>click the chip</em>, Edit price sources',
  }) +
  proscons({
    pros: [
      'The chip answers "what is it set to" without opening anything: green dot, currency, source.',
      'Big targets for the choices people actually change; the price sources, which are rarely changed, cannot be changed by accident.',
      'The PC page is a board: everything visible at once, no scrolling past source cards.',
      'The editor over the page keeps your place, and Cancel really cancels.',
    ],
    cons: [
      'The chip is a new idea in the header: it does not say "settings" until you know (it needs a tooltip and a gear glyph).',
      'Sign out is in two different places on the phone and the PC.',
      'The phone page still scrolls, and the editor is a second layer (page, then sheet).',
      'The chip must stay honest: a health state change (offline, quota) has to reach it.',
    ],
    notes: [
      'A <code>StatusChip</code> reading the same state the selects read, plus <code>dataHealth</code> for the dot colour (the existing <code>src/lib/dataHealth.ts</code> classification); <code>view === \'settings\'</code> as in A.',
      'The editor is the Price Sources modal as it is, reused through <code>Modal</code> (it already has the focus trap and Escape). The table is read from <code>usePriceSources</code>.',
      'Radio cards and the chip grid are plain buttons with <code>aria-pressed</code>; the currency list is the existing one.',
      'Deals keeps its stepper (one hook, two views); Sign out stays in the PC header, moves to the page foot on the phone only.',
    ],
  });
