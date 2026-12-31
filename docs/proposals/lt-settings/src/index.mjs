// The index page: what was asked, today's top bar, the four choices, and the questions with a free comment
// under each one and one Additional comments field (Copy and Save .txt include every comment, labelled).
import { strip, TODAY_PHONE, TODAY_PC } from './kit.mjs';

export const QUESTIONS = [
  {
    t: '1. Which design do you pick?',
    why: 'Open each page: all four clear the phone\'s top bar and put the data source, currency and price sources on a Settings page. They differ in how you reach it and how it is laid out.',
    o: [
      'A: a gear opens one scrolling Settings page (a view, like Magazines and Deals)',
      'B: an avatar menu, Settings as a grouped list that drills into one screen per setting (split view on the PC)',
      'C: a status chip opens a board of tiles, the price sources read-only with an editor over the page',
      'D: a gear opens a sheet (a drawer on the PC) of accordion sections, no new view',
      'A mix (say which parts in the comment)',
      'None of them (say what is wrong in the comment)',
    ],
  },
  {
    t: '2. Magazines on the phone bar',
    why: 'Magazines is not a setting, but it takes a slot in the bar. A, C and D keep it as an icon; B moves it into the avatar menu.',
    o: ['Stays in the bar as an icon', 'Moves into a menu (as in B)', 'Something else (say below)'],
  },
  {
    t: '3. What does the PC top bar do? (the Chrome app keeps the desktop layout)',
    why: 'The drawings change the phone and the PC alike. The PC has room, so it could keep some of today\'s controls.',
    o: [
      'Same as the phone: the selects and Sources leave the bar everywhere (as drawn)',
      'The PC keeps the currency and data selects as shortcuts and also gets the Settings entrance; only Sources moves',
      'The PC stays exactly as today and only gains the Settings page; the phone changes',
    ],
  },
  {
    t: '4. Where does Sign out live?',
    why: 'Today it is the last button in the header on both. A and D put it inside Settings, B in the avatar menu (and at the foot of Settings), C keeps it in the PC header and moves it to the page foot on the phone.',
    o: [
      'Inside Settings only (A, D)',
      'In the account menu, repeated at the foot of Settings (B)',
      'In the PC header, and inside Settings on the phone (C)',
      'It stays in the header on both, as today',
    ],
  },
  {
    t: '5. The deal percentage: one place or two?',
    why: 'It is edited in the Deals view today. The drawings add it to Settings; the question is whether the Deals view keeps its own stepper (both change the same number, Firestore is written once).',
    o: [
      'Two places: Settings and the Deals view both edit it (A, C, D)',
      'Settings only; the Deals view shows the number and a link (B)',
      'The Deals view only; Settings links to it',
    ],
  },
  {
    t: '6. Where do the storage facts go?',
    why: 'The tray\'s Settings... item opens a small dialog today (sets, prices refreshed, version, Firebase project, connection, data choice). The pages fold it into Settings in different ways.',
    o: [
      'A block in Settings (About this copy, as in B, C and D)',
      'Under the Data source setting (as in A)',
      'Keep the small dialog as it is, and leave Settings without it',
    ],
  },
  {
    t: '7. The tray\'s Settings... item and the quick action',
    why: 'It opens the storage dialog through <code>/?open=storage</code>. With a Settings page it could open that instead.',
    o: ['Open the new Settings page (the old dialog goes)', 'Keep opening the old dialog', 'Open the Settings page at About this copy'],
  },
  {
    t: '8. The Looks palette button (the round button at the bottom right)',
    why: 'It is not in the top bar, so it is outside the brief; the question is whether it should join Settings.',
    o: ['Leave it where it is', 'Move it into Settings and drop the round button', 'Keep it and add a row in Settings too'],
  },
  {
    t: '9. Editing price sources on the phone',
    why: 'Seven sources, each with five fields. The pages show four ways: all cards open (A), a list with one edit screen per source (B), a read-only table with an editor over the page (C), accordion rows (D).',
    o: [
      'All the cards on the page, as today (A)',
      'A list, one edit screen per source (B)',
      'Read-only, with an editor sheet (C)',
      'Accordion rows, one open at a time (D)',
    ],
  },
  {
    t: '10. Should Settings have an address?',
    why: 'Magazines and Deals are in-app state, so the browser Back button leaves the app from either. An address (for example <code>/?open=settings</code>) would make Back return to the sets and let the tray and the home-screen shortcuts link to it.',
    o: ['In-app state only, like Magazines and Deals', 'An address, so Back returns to the sets'],
  },
];

const pick = (l, t, p, href) =>
  `<a class="pickc" href="${href}"><h3><span class="ab">${l}</span>${t}</h3>${p}</a>`;

export default () => {
  const today = `<section class="panel"><h2>The top bar today</h2><p>Eight things share one row on the phone, and the data select is cut short (drawn here from the app's own header, App.tsx).</p><figcaption><span class="tag-b">Today</span>Phone</figcaption>${strip(TODAY_PHONE, true)}<figcaption><span class="tag-b">Today</span>PC (Chrome app, a full-width window)</figcaption>${strip(TODAY_PC, false)}</section>`;
  const picks = `<section class="panel"><h2>The four choices</h2><div class="picks">${[
    pick('A', 'Gear, one page', '<p>One gear. Settings is a view of its own with a card for each thing, the price source cards moved as they are.</p><p><b>Phone bar:</b> logo, search, Magazines, Deals, bell, gear.</p>', 'a.html'),
    pick('B', 'Account menu, drill-in', '<p>An avatar menu. Settings is a grouped list; each row opens its own screen. A split view on the PC.</p><p><b>Phone bar:</b> logo, search, Deals, bell, avatar.</p>', 'b.html'),
    pick('C', 'Status chip, tiles', '<p>A chip shows the state and opens a board of tiles. Price sources are read-only with an editor over the page.</p><p><b>Phone bar:</b> logo, search, Magazines, Deals, bell, chip.</p>', 'c.html'),
    pick('D', 'Settings sheet', '<p>A gear opens a sheet (a drawer on the PC) of accordion sections. No new view, you return to the same place.</p><p><b>Phone bar:</b> logo, search, Magazines, Deals, bell, gear.</p>', 'd.html'),
  ].join('')}</div><p style="margin-top:12px">Every page shows the phone and the PC (Chrome app, desktop layout), what stays and what moves, where the deal percentage and Sign out go, and a screen you can tap through. Nothing is built: this item is only the drawings.</p></section>`;
  const qs = `<section class="panel" id="qs" data-title="Brick Tracker: Settings page (data source, currency, price sources)"><h2>Your answers</h2><div id="qlist"></div><span style="display:block;font-size:11px;font-weight:800;color:#6b7280;margin-top:14px;text-transform:uppercase">Additional comments</span><textarea id="extra" aria-label="Additional comments"></textarea><div class="actions"><button type="button" id="copy">Copy answers</button><button type="button" id="save">Save answers (.txt)</button><span class="done" id="done" role="status"></span></div><pre id="out"></pre></section>`;
  const intro = `<section class="panel"><h1>Brick Tracker: a Settings page</h1><p>You said: "the lego tracker on the phone has a messy top bar: the data source, currency, price sources should be put in a dedicated settings page". These four pages draw that in four ways, each in the app's current look, with a phone and a PC (Chrome app) version. Pick one below, or a mix, and comment on anything.</p></section>`;
  return intro + today + picks + qs;
};

export const indexScript = `
var QS = ${JSON.stringify(QUESTIONS)};
var list = document.getElementById('qlist');
QS.forEach(function (q, i) {
  var d = document.createElement('div');
  d.className = 'q'; d.dataset.q = q.t;
  var h = document.createElement('h3'); h.textContent = q.t; d.appendChild(h);
  if (q.why) { var p = document.createElement('p'); p.className = 'why'; p.innerHTML = q.why; d.appendChild(p); }
  q.o.forEach(function (o) {
    var l = document.createElement('label'); l.className = 'opt';
    var r = document.createElement('input'); r.type = 'radio'; r.name = 'q' + i; r.value = o;
    l.appendChild(r); l.appendChild(document.createTextNode(' ' + o)); d.appendChild(l);
  });
  var c = document.createElement('span'); c.className = 'cl'; c.textContent = 'Comment (optional)'; d.appendChild(c);
  var ta = document.createElement('textarea'); ta.setAttribute('aria-label', 'Comment on ' + q.t); d.appendChild(ta);
  list.appendChild(d);
});
var qs = document.getElementById('qs');
function answers() {
  var lines = [qs.dataset.title, 'Answered ' + new Date().toLocaleString('en-GB'), ''];
  var chosen = list.firstElementChild.querySelector('input:checked');
  lines.push('Chosen design: ' + (chosen ? chosen.value : '(none picked yet)'), '');
  qs.querySelectorAll('.q').forEach(function (q) {
    var picked = [].slice.call(q.querySelectorAll('input:checked')).map(function (x) { return x.value; });
    lines.push(q.dataset.q);
    lines.push('  Answer: ' + (picked.length ? picked.join('; ') : '(none)'));
    lines.push('  Comment on "' + q.dataset.q + '": ' + (q.querySelector('textarea').value.trim() || '(none)'));
    lines.push('');
  });
  lines.push('Additional comments: ' + (document.getElementById('extra').value.trim() || '(none)'));
  return lines.join('\\n');
}
var out = document.getElementById('out');
function refresh() { out.textContent = answers(); }
qs.addEventListener('input', refresh);
qs.addEventListener('change', refresh);
refresh();
function done(msg) { var d = document.getElementById('done'); d.textContent = msg; setTimeout(function () { d.textContent = ''; }, 3000); }
document.getElementById('copy').addEventListener('click', function () {
  var text = answers();
  function fallback() { var t = document.createElement('textarea'); t.value = text; document.body.appendChild(t); t.select(); document.execCommand('copy'); t.remove(); done('Copied.'); }
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(function () { done('Copied.'); }, fallback);
  else fallback();
});
document.getElementById('save').addEventListener('click', function () {
  var a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([answers()], { type: 'text/plain' }));
  a.download = 'lt-settings-answers.txt';
  a.click();
  setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  done('Saved.');
});
`;
