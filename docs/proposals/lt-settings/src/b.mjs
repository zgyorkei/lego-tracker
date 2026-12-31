// Choice B: "Account menu, drill-in". An avatar button opens a small menu (Settings, Magazines on the phone,
// Sign out). Settings on the phone is an iOS-style grouped list, each row opens its own screen; on the PC it
// is a split view (rail on the left, detail on the right, the sources as a table).
import { ico, hdr, mainPane, phoneFrame, pcFrame, dataCards, curChips, stepper, dealText, srcIntro, srcFields, addReset, statusDl, SOURCES, CURRENCIES, KIND_TEXT } from './kit.mjs';
import { head, moveTable, beforeAfter, figures, proscons, subPane } from './parts.mjs';

const MENU = ['search', 'deals', 'bell'];
const PH_BAR = (a, m) => [...MENU, ['avatar', a, m]];
const PC_BAR = (a, m) => ['search', 'mag', 'deals', 'bell', ['avatar', a, m]];

const menu = (phone) =>
  `<div class="ov" data-ov="menu"><div class="scrim" style="background:transparent" data-hide="menu"></div><div class="drop"><div class="mh"><span class="avatar">Z</span><span><b>Zoltan</b><small>Signed in with Google</small></span></div><button type="button" class="mi" data-go="${phone ? 'set' : 'p-data'}">${ico('gear', 18)} Settings</button>${phone ? `<button type="button" class="mi">${ico('book', 18)} Magazines<span class="bdg">2</span></button>` : ''}<button type="button" class="mi dg">${ico('out', 18)} Sign out</button></div></div>`;

const chev = ico('right', 16).replace('class="i"', 'class="i ch"');
const row = (go, ic, label, v, sub = '') =>
  `<button type="button" class="lrow" data-go="${go}"><span class="ri">${ico(ic, 16)}</span><span class="t2">${label}${sub ? `<small>${sub}</small>` : ''}</span><span class="v">${v}</span>${chev}</button>`;
const info = (a, b) => `<div class="lrow"><span class="t2">${a}</span><span class="v">${b}</span></div>`;
const dealV = '<span><span data-echo="deal">20</span>%</span>';

const NAMES = { HUF: 'Hungarian forint', EUR: 'Euro', USD: 'US dollar', GBP: 'Pound sterling', CHF: 'Swiss franc', PLN: 'Polish zloty', CZK: 'Czech koruna', DKK: 'Danish krone', SEK: 'Swedish krona', NOK: 'Norwegian krone', RON: 'Romanian leu', BGN: 'Bulgarian lev', ISK: 'Icelandic krona' };

const tbar = (back, backLabel, title) =>
  `<div class="tbar"><button type="button" class="backl" data-go="${back}">${ico('left', 14)} ${backLabel}</button><h2>${title}</h2><span class="sp2"></span></div>`;
const drill = (name, back, backLabel, title, inner) => subPane(name, `${tbar(back, backLabel, title)}<div class="pg">${inner}</div>`);

// ---- phone ----
const phoneRoot = `${tbar('main', 'Sets', 'Settings')}<div class="pg">
<div class="lh">Preferences</div><div class="lst">${row('data', 'db', 'Data source', '<span data-echo="data">Auto</span>')}${row('cur', 'money', 'Display currency', '<span data-echo="cur">HUF</span>')}${row('deal', 'pct', 'Deal percentage', dealV)}</div>
<div class="lh">Prices</div><div class="lst">${row('src', 'bag', 'Price sources', '7 of 15', 'Where each set\'s prices are looked up')}</div>
<div class="lh">About this copy</div><div class="lst">${info('Sets', '64')}${info('Prices refreshed', 'today 04:00')}${info('Connection', '<i class="okdot"></i>online')}${info('Firebase project', 'lego-tracker-demo')}${info('Version', 'Build 1f3c9ab')}</div>
<div class="lh">Account</div><div class="lst"><div class="lrow"><span class="avatar" style="width:30px;height:30px;font-size:12px">Z</span><span class="t2">Zoltan<small>Signed in with Google</small></span></div><button type="button" class="lrow dgr">${ico('out', 16)} <span class="t2">Sign out</span></button></div>
</div>`;

const curRows = `<div class="lst" data-pick="cur">${CURRENCIES.map((c, i) => `<button type="button" class="lrow${i === 0 ? ' on' : ''}" data-v="${c}"><span class="t2"><b>${c}</b><small>${NAMES[c]}</small></span><span class="ck2">${ico('check', 18)}</span></button>`).join('')}</div>`;

const srcRows = `<div class="lst">${SOURCES.map((s) => `<button type="button" class="lrow" data-go="srced"><i class="dotc" style="background:${s.color}"></i><span class="t2">${s.name}<small>${KIND_TEXT[s.kind]}</small></span><span class="v">${s.cur}</span>${chev}</button>`).join('')}</div>`;

const phonePanes =
  mainPane('main', PH_BAR('data-show="menu"', 'hl'), true, '', true) +
  subPane('set', phoneRoot, { phone: false }) +
  drill('data', 'set', 'Settings', 'Data source', `<p class="lead">Where your sets come from on this device. Kept on this device only.</p>${dataCards()}`) +
  drill('cur', 'set', 'Settings', 'Currency', `<p class="lead">Every price is shown in this currency. A shop's own price stays as the shop gives it.</p>${curRows}`) +
  drill('deal', 'set', 'Settings', 'Deal percentage', `<p class="lead">${dealText()}</p><div class="sc" style="text-align:center">${stepper()}</div><div class="note ok">The Deals view has no stepper of its own in this choice: it shows the number and a link back here.</div>`) +
  drill('src', 'set', 'Settings', 'Price sources', `<p class="lead">${srcIntro(true)}</p>${srcRows}<button type="button" class="addrow">${ico('plus', 15)} Add price source (7 of 15)</button><div class="foot2"><button type="button" class="lnk">Reset defaults</button></div>`) +
  drill('srced', 'src', 'Sources', SOURCES[2].name, `<div class="sc">${srcFields(SOURCES[2], true)}</div><div style="display:grid;gap:8px"><button type="button" class="btn go wide" data-go="src">Save</button><button type="button" class="btn red wide" data-go="src">${ico('x', 14)} Remove this source</button></div>`) +
  menu(true);

// ---- PC: a split view, one pane per rail row so the rail keeps its place ----
const RAIL = [
  ['p-data', 'db', 'Data source', '<span data-echo="data">Auto</span>'],
  ['p-cur', 'money', 'Display currency', '<span data-echo="cur">HUF</span>'],
  ['p-deal', 'pct', 'Deal percentage', dealV],
  ['p-src', 'bag', 'Price sources', '7 of 15'],
  ['p-about', 'info', 'About this copy', ''],
];
const pcPane = (id, selected, detail) => {
  const rail = `<button type="button" class="lrow" data-go="main">${ico('left', 14)} <span class="t2">Back to sets</span></button>${RAIL.map(([g, ic, t, v]) => `<button type="button" class="lrow${g === selected ? ' sel2' : ''}" data-go="${g}"><span class="ri">${ico(ic, 15)}</span><span class="t2">${t}</span><span class="v">${v}</span></button>`).join('')}<button type="button" class="lrow dgr" style="border-top:2px solid #000">${ico('out', 16)} <span class="t2">Sign out</span></button>`;
  return `<div class="pane" data-pane="${id}">${hdr(PC_BAR('data-show="menu"', 'on'), false)}<div class="split" style="flex:1;min-height:0;height:auto;grid-template-rows:minmax(0,1fr)"><div class="rail">${rail}</div><div class="main">${detail}</div></div></div>`;
};
const ph = (t, s = '') => `<div class="ptitle"><h2>${t}</h2></div>${s ? `<p class="lead">${s}</p>` : ''}`;
const table = `<div class="sc"><div class="tbl"><table class="tb"><thead><tr><th>Source</th><th>URL template</th><th>Currency</th><th>How it is read</th><th></th></tr></thead><tbody>${SOURCES.map((s) => `<tr><td><i class="dotc" style="background:${s.color};vertical-align:-2px;margin-right:6px"></i><b>${s.name}</b></td><td><div class="url">${s.url}</div></td><td>${s.cur}</td><td>${KIND_TEXT[s.kind]}</td><td><button type="button" class="btn flat mini" data-go="p-srced">Edit</button></td></tr>`).join('')}</tbody></table></div>${addReset(false)}</div>`;

const pcPanes =
  mainPane('main', PC_BAR('data-show="menu"', 'hl'), false, '', true) +
  pcPane('p-data', 'p-data', `${ph('Data source', 'Where your sets come from on this device. Kept on this device only.')}<div style="max-width:560px">${dataCards()}</div>`) +
  pcPane('p-cur', 'p-cur', `${ph('Display currency', 'Every price is shown in this currency. A shop\'s own price stays as the shop gives it.')}<div class="sc" style="max-width:560px">${curChips()}</div>`) +
  pcPane('p-deal', 'p-deal', `${ph('Deal percentage', dealText())}<div class="sc" style="max-width:560px">${stepper()}</div>`) +
  pcPane('p-src', 'p-src', `${ph('Price sources', srcIntro(false))}${table}`) +
  pcPane('p-srced', 'p-src', `<div class="ptitle"><button type="button" class="backl" data-go="p-src">${ico('left', 14)} Price sources</button><h2>${SOURCES[2].name}</h2></div><div class="sc" style="max-width:640px">${srcFields(SOURCES[2], false)}</div><div style="display:flex;gap:8px"><button type="button" class="btn go" data-go="p-src">Save</button><button type="button" class="btn red" data-go="p-src">${ico('x', 14)} Remove this source</button></div>`) +
  pcPane('p-about', 'p-about', `${ph('About this copy', 'What the tray\'s Settings... showed, in one place.')}<div class="sc" style="max-width:560px">${statusDl()}</div>`) +
  menu(false);

export default () =>
  head({
    letter: 'B',
    title: 'Account menu, drill-in',
    lead: 'The top bar is cleared the most: an avatar button opens a small account menu (Settings, Magazines on the phone, Sign out) and everything else leaves. On the phone Settings is a grouped list that shows each current value, and every row opens its own small screen. On the PC it is a split view: a list on the left, the chosen setting on the right, the price sources as a table.',
    reach: '<p><b>Phone:</b> tap the avatar at the right of the bar, then Settings. Pushed screens (Data source, Currency, Price sources) hide the bottom bar and have a back arrow, like a phone\'s own Settings app. <b>PC:</b> the avatar menu, then Settings; Magazines stays in the header because there is room.</p>',
  }) +
  moveTable([
    ['Display currency', 'Moves: a row in Settings showing HUF, opens a pick-one list', 'Moves: a rail row, chips on the right', true],
    ['Data source select', 'Moves: a row showing Auto, opens three radio cards', 'Moves: a rail row', true],
    ['Sources button and its modal', 'Moves: a row (7 of 15) opens a list; each source opens its own edit screen', 'Moves: a table with an Edit button per source', true],
    ['Deal percentage', 'Only in Settings; the Deals view shows the number and a link', 'Same', true],
    ['Sign out', 'In the avatar menu, repeated at the foot of Settings', 'In the avatar menu and at the foot of the rail', true],
    ['Magazines', 'Moves into the avatar menu', 'Stays in the header', true],
    ['Deals, bell, search', 'Stay (icons)', 'Stay'],
    ['Avatar (new)', 'Last in the bar', 'Last in the bar'],
    ['Looks palette button', 'Unchanged', 'Unchanged'],
  ]) +
  beforeAfter(PH_BAR('', 'hl'), PC_BAR('', 'hl')) +
  figures({
    phone: phoneFrame('bph', phonePanes),
    pc: pcFrame('bpc', pcPanes),
    phoneCap: 'Phone: <em>tap the avatar</em>, Settings, then any row',
    pcCap: 'PC (Chrome app, desktop layout): <em>click the avatar</em>, Settings, then the rail',
  }) +
  proscons({
    pros: [
      'The cleanest top bar on the phone: four items, and the avatar is a familiar way to find account things.',
      'No long scroll: each screen has one job, and the list shows every current value at a glance.',
      'Editing one source is a small screen, which suits a phone far better than seven open cards.',
      'Sign out sits where people look for it.',
    ],
    cons: [
      'The most to build: a menu, a stack of screens on the phone and a split view on the PC.',
      'Magazines moves behind a menu on the phone: one more tap for something used by itself.',
      'A rail on the PC is a layout the app does not have yet.',
      'Two ways to Sign out, and the avatar hides what the gear says plainly.',
    ],
    notes: [
      'New <code>AccountMenu</code> popover (a button and a positioned panel, not a Modal) and <code>view === \'settings\'</code> with a <code>screen</code> state for the phone stack; the PC rail is the same state. Browser Back would need the screen state in history, or Back leaves Settings.',
      'The Price Sources modal body is split in two: a source list and a <code>SourceEditor</code> for one source; <code>usePriceSources</code> is unchanged, an unsaved edit lives in the screen\'s own state.',
      'Currency and data rows read the same App state as the selects did; <code>DealsView</code> shows the percentage read-only and links to Settings (its stepper and <code>DealThreshold.tsx</code> move).',
      'The tray\'s <code>/?open=storage</code> lands on About this copy; <code>WebStorageDialog</code> folds into it.',
    ],
  });
