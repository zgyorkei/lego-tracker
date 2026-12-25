/* eslint @typescript-eslint/no-unused-vars: ["warn", { "varsIgnorePattern": "^LT$" }] */
// Shared by the four design pages: the mock data, the deal rule, the set card, the app shell
// (header, status filter, phone bottom menu, add/palette buttons, toast) and the per-set percentage dialog.
// Every number here is mock data, drawn to show the screens; nothing is read from the shop sites.
const LT = (() => {
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const fmt = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + ' Ft';
  const clamp = (v) => Math.max(1, Math.min(90, Math.round(Number(v) || 0)));

  // The product lines as drawn: DC and Batman merged, Creator 3-in-1 on its own (both are questions).
  const LINES = [
    { k: 'sw', label: 'Star Wars', color: '#facc15', note: 'with Ultimate Collector Series' },
    { k: 'ideas', label: 'IDEAS', color: '#0ea5e9', note: 'fan-designed sets' },
    { k: 'dc', label: 'DC / Batman', color: '#1d4ed8', note: 'two names at the sources, one line here' },
    { k: 'marvel', label: 'Marvel', color: '#dc2626', note: 'Avengers, Spider-Man' },
    { k: 'c3', label: 'Creator 3-in-1', color: '#f59e0b', note: 'its own line, not under Creator' },
    { k: 'icons', label: 'Icons', color: '#7c3aed', note: 'was Creator Expert' },
    { k: 'technic', label: 'Technic', color: '#475569', note: '' },
    { k: 'hp', label: 'Harry Potter', color: '#92400e', note: '' },
    { k: 'lotr', label: 'Lord of the Rings', color: '#15803d', note: '' },
    { k: 'cmf', label: 'Minifigures', color: '#db2777', note: 'collectible series' },
  ];
  // list, lego = the official lego.com price (legoPriceHuf), best = the lowest tracked source, paid = purchased sets.
  const SETS = [
    { n: '75192', name: 'Millennium Falcon', line: 'sw', list: 'planned', prio: 'high', lego: 279990, best: 209990, src: 'kocka.hu', color: '#374151' },
    { n: '75367', name: 'Venator-Class Republic Attack Cruiser', line: 'sw', list: 'planned', prio: 'medium', lego: 169990, best: 139990, src: 'alza.hu', color: '#9ca3af' },
    { n: '21348', name: "Dungeons & Dragons: Red Dragon's Tale", line: 'ideas', list: 'planned', prio: 'high', lego: 144990, best: 124990, src: 'BrickLink', color: '#b91c1c' },
    { n: '21330', name: 'Home Alone', line: 'ideas', list: 'planned', prio: 'medium', lego: 99990, best: 94990, src: 'Tesco', color: '#b45309' },
    { n: '76252', name: 'Batcave - The Shadow Box', line: 'dc', list: 'planned', prio: 'medium', lego: 69990, best: 52990, src: 'alza.hu', color: '#1f2937' },
    { n: '76271', name: 'Batman: The Animated Series Gotham City', line: 'dc', list: 'planned', prio: 'low', lego: 99990, best: 79990, src: 'kocka.hu', color: '#312e81' },
    { n: '76269', name: 'Avengers Tower', line: 'marvel', list: 'planned', prio: 'high', lego: 149990, best: 109990, src: 'kockaaruhaz.hu', color: '#b91c1c' },
    { n: '31120', name: 'Medieval Castle', line: 'c3', list: 'planned', prio: 'medium', lego: 24990, best: 18990, src: 'kocka.hu', color: '#78716c' },
    { n: '31129', name: 'Majestic Tiger', line: 'c3', list: 'planned', prio: 'low', lego: 9990, best: 8490, src: 'Tesco', color: '#f97316' },
    { n: '31393', name: 'Forest Animals: Gray Wolf', line: 'c3', list: 'planned', prio: 'medium', lego: 18990, best: 13990, src: 'kockaaruhaz.hu', color: '#9ca3af' },
    { n: '10333', name: 'The Lord of the Rings: Barad-dûr', line: 'lotr', list: 'planned', prio: 'low', lego: 194990, best: 149990, src: 'kocka.hu', color: '#374151' },
    { n: '76419', name: 'Hogwarts Castle and Grounds', line: 'hp', list: 'planned', prio: 'high', lego: 54990, best: 39990, src: 'alza.hu', color: '#92400e' },
    { n: '42143', name: 'Ferrari Daytona SP3', line: 'technic', list: 'planned', prio: 'medium', lego: 139990, best: 134990, src: 'BrickLink', color: '#dc2626' },
    { n: '71047', name: 'Dungeons & Dragons Minifigures', line: 'cmf', list: 'planned', prio: 'medium', lego: 1690, best: 1690, src: 'Tesco', color: '#7c3aed' },
    { n: '10305', name: "Lion Knights' Castle", line: 'icons', list: 'purchased', prio: 'high', lego: 154990, paid: 129990, color: '#6b7280' },
    { n: '76210', name: 'Hulkbuster', line: 'marvel', list: 'purchased', prio: 'low', lego: 64990, paid: 49990, color: '#b91c1c' },
  ];
  // The percentage: one global value, and an own value for a few sets that wins for that set only.
  const S = { global: 20, own: { '21348': 10, '10333': 30 } };
  const OWN0 = JSON.stringify(S.own);

  const lineOf = (k) => LINES.find((l) => l.k === k);
  const setOf = (n) => SETS.find((s) => s.n === n);
  const disc = (s) => {
    const p = s.list === 'planned' ? s.best : s.paid;
    return s.lego > 0 && p > 0 ? Math.round(((s.lego - p) / s.lego) * 1000) / 10 : 0;
  };
  const hasOwn = (s) => S.own[s.n] != null;
  const thr = (s) => (hasOwn(s) ? S.own[s.n] : S.global);
  const isDeal = (s) => s.list === 'planned' && disc(s) > 0 && disc(s) >= thr(s);
  const byDisc = (a, b) => disc(b) - disc(a);
  const sum = (a, k) => a.reduce((t, s) => t + (s[k] || 0), 0);

  /** The sets for a status tab (all, planned, purchased, deals) narrowed to one line (or none). */
  const visible = (tab, line) => {
    const base = line ? SETS.filter((s) => s.line === line) : SETS.slice();
    if (tab === 'deals') return base.filter(isDeal).sort(byDisc);
    return tab === 'all' ? base : base.filter((s) => s.list === tab);
  };
  const counts = (line) => ({
    all: visible('all', line).length,
    planned: visible('planned', line).length,
    purchased: visible('purchased', line).length,
    deals: visible('deals', line).length,
  });
  const lineCount = (k, tab) => visible(tab || 'all', k).length;

  const ICON = {
    search: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
    plus: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
    palette: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><circle cx="12" cy="12" r="9"/><circle cx="8" cy="10" r="1.5" fill="currentColor"/><circle cx="12" cy="7.5" r="1.5" fill="currentColor"/><circle cx="16" cy="10" r="1.5" fill="currentColor"/></svg>',
    bag: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6"><path d="M6 7h12l1 13H5zM9 7a3 3 0 0 1 6 0"/></svg>',
    book: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linejoin="round"><path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2zM4 19V5"/></svg>',
    tag: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linejoin="round"><path d="M3 12V4h8l10 10-8 8z"/><circle cx="7.5" cy="8.5" r="1.4" fill="currentColor"/></svg>',
    bell: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#000" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9a6 6 0 0 1 12 0c0 6 2 7 2 7H4s2-1 2-7M10 20a2 2 0 0 0 4 0"/></svg>',
    out: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/></svg>',
    brick: '<svg width="22" height="22" viewBox="0 0 24 24"><rect x="2" y="10" width="20" height="10" rx="1.5" fill="#e3000b" stroke="#000" stroke-width="1.5"/><rect x="5" y="6" width="5" height="4" rx="1" fill="#e3000b" stroke="#000" stroke-width="1.5"/><rect x="14" y="6" width="5" height="4" rx="1" fill="#e3000b" stroke="#000" stroke-width="1.5"/></svg>',
    all: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"><rect x="4" y="4" width="6.5" height="6.5" rx="1.2"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.2"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.2"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.2"/></svg>',
    planned: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"><path d="M6 3h12v18l-6-4-6 4z"/></svg>',
    purchased: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12l5 5 9-10"/></svg>',
    deals: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"><path d="M3 12V4h8l10 10-8 8z"/><circle cx="7.5" cy="8.5" r="1.4" fill="currentColor"/></svg>',
    pin: '<svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2l3 7 7 1-5 5 1 7-6-4-6 4 1-7-5-5 7-1z"/></svg>',
    back: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg>',
    filter: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M3 5h18M6 12h12M10 19h4"/></svg>',
  };
  const brick = (c) =>
    '<svg viewBox="0 0 100 100" aria-hidden="true"><rect x="14" y="44" width="72" height="38" rx="4" fill="' + c + '"/><rect x="14" y="44" width="72" height="8" rx="3" fill="#fff" opacity=".25"/><g fill="' + c + '"><rect x="24" y="30" width="16" height="16" rx="3"/><rect x="42" y="30" width="16" height="16" rx="3"/><rect x="60" y="30" width="16" height="16" rx="3"/></g><g fill="#000" opacity=".15"><rect x="24" y="40" width="16" height="6"/><rect x="42" y="40" width="16" height="6"/><rect x="60" y="40" width="16" height="6"/></g></svg>';

  const lineChip = (l) => '<span class="lt"><i class="dot" style="background:' + l.color + '"></i>' + esc(l.label) + '</span>';
  const pctChip = (s, both) => {
    const own = hasOwn(s);
    return (
      '<button type="button" class="dpct' + (own ? ' own' : '') + '" data-act="own-open" data-n="' + s.n + '" title="The deal percentage for this set">' +
      (own ? ICON.pin + 'Own ' + S.own[s.n] + '%' + (both ? '<small>global ' + S.global + '%</small>' : '') : 'Global ' + S.global + '%') +
      '</button>'
    );
  };
  const stepper = (cls, attrs, value, own) =>
    '<span class="step' + (own ? ' own' : '') + '"><button type="button" ' + attrs + ' data-d="-1" aria-label="Lower">&minus;</button><input type="number" min="1" max="90" value="' + value + '" aria-label="Percent"><span>%</span><button type="button" ' + attrs + ' data-d="1" aria-label="Higher">+</button></span>';
  /** The per-set stepper on a card: shows what applies, violet when it is this set's own. */
  const miniStep = (s) =>
    '<div class="mini">Deal at ' +
    '<span class="step' + (hasOwn(s) ? ' own' : '') + '"><button type="button" data-act="row-step" data-n="' + s.n + '" data-d="-1" aria-label="Lower">&minus;</button>' +
    '<input type="number" min="1" max="90" value="' + thr(s) + '" data-own-in="' + s.n + '" aria-label="Deal percentage for ' + esc(s.name) + '"><span>%</span>' +
    '<button type="button" data-act="row-step" data-n="' + s.n + '" data-d="1" aria-label="Higher">+</button></span>' +
    (hasOwn(s) ? '<button type="button" class="lnk" data-act="own-clear" data-n="' + s.n + '">Use global ' + S.global + '%</button>' : '<span>(global)</span>') +
    '</div>';

  /** A set card. o.line: line chip (default on); o.pct: 'always' | 'own' | 'none'; o.flag: corner flag on deals; o.mini: inline stepper. */
  function card(s, o = {}) {
    const d = disc(s), deal = isDeal(s), tags = [];
    if (o.line !== false) tags.push(lineChip(lineOf(s.line)));
    if (s.list === 'planned' && (o.pct === 'always' || (o.pct === 'own' && hasOwn(s)))) tags.push(pctChip(s, true));
    const flag = o.flag && deal ? '<div class="dflag">&minus;' + d.toFixed(1) + '%</div>' : '';
    const prs =
      s.list === 'planned'
        ? '<div><div class="lbl">lego.com</div><div class="price">' + fmt(s.lego) + '</div></div><div><div class="lbl">Lowest &middot; ' + esc(s.src) + '</div><div class="price low">' + fmt(s.best) + (d > 0 ? '<span class="dp' + (deal ? ' hot' : '') + '">&minus;' + d.toFixed(1) + '%</span>' : '') + '</div></div>'
        : '<div><div class="lbl">lego.com</div><div class="price">' + fmt(s.lego) + '</div></div><div><div class="lbl">Paid</div><div class="price low">' + fmt(s.paid) + '</div></div>';
    const foot = o.mini && s.list === 'planned' ? miniStep(s) : s.list === 'planned' ? '<span class="buy">Purchased</span>' : '<span class="b purchased">Purchased</span>';
    return (
      '<article class="card' + (s.list === 'purchased' ? ' purchased' : '') + (o.dim ? ' dim' : '') + '" data-n="' + s.n + '">' + flag +
      '<div class="img">' + brick(s.color) + '<span class="prio ' + s.prio + '">' + s.prio + '</span></div>' +
      '<div class="body"><div><h3>' + esc(s.name) + '</h3><div class="num">#' + s.n + ' &#8599;</div><div class="tags">' + tags.join('') + '</div></div>' +
      '<div class="prs">' + prs + '</div><div class="foot">' + foot + '</div></div></article>'
    );
  }

  const seg = (tab, cnt, withDeals) => {
    const T = [['all', 'All'], ['planned', 'Planned'], ['purchased', 'Purchased']];
    if (withDeals) T.push(['deals', 'Deals']);
    return '<div class="seg">' + T.map(([k, l]) => '<button type="button" data-act="tab" data-tab="' + k + '" class="' + (tab === k ? 'on' : '') + '">' + l + '<span class="c' + (cnt[k] ? '' : ' z') + '">' + cnt[k] + '</span></button>').join('') + '</div>';
  };
  const bottom = (tab, cnt, withDeals) => {
    const T = [['all', 'All'], ['planned', 'Planned'], ['purchased', 'Purchased']];
    if (withDeals) T.push(['deals', 'Deals']);
    return '<nav class="bbar" aria-label="Show">' + T.map(([k, l]) => '<button type="button" data-act="tab" data-tab="' + k + '" class="' + (tab === k ? 'on' : '') + '">' + ICON[k] + l + (k === 'deals' && cnt.deals ? '<span class="bdg">' + cnt.deals + '</span>' : '') + '</button>').join('') + '</nav>';
  };
  const toolbar = (ctx, left, right, noSort) =>
    '<div class="bar"><div class="grp">' + (left || '') + (noSort ? '' : '<span class="pill">Date (Newest) &#9662;</span>') + '</div><div class="grp">' + (right || '') + '</div></div>';
  const rightPills = '<span class="pill">Gift Registry</span><span class="pill">API</span><span class="pill on">Update all</span>';
  const stats = (list) => {
    const pl = list.filter((s) => s.list === 'planned'), pu = list.filter((s) => s.list === 'purchased');
    return '<div class="stats"><div class="stat"><div class="l">Planned</div><div class="v">' + fmt(sum(pl, 'best')) + ' / ' + fmt(sum(pl, 'lego')) + '</div></div><div class="stat g"><div class="l">Purchased</div><div class="v">' + fmt(sum(pu, 'paid')) + '</div></div></div>';
  };
  const globalStep = () => '<span class="step"><button type="button" data-act="g-step" data-d="-1" aria-label="Lower">&minus;</button><input type="number" min="1" max="90" value="' + S.global + '" data-g aria-label="Global deal percentage"><span>%</span><button type="button" data-act="g-step" data-d="1" aria-label="Higher">+</button></span>';
  /** The line "Near misses": planned sets that are under their percentage, nearest first. */
  const near = (line) => visible('planned', line).filter((s) => !isDeal(s) && disc(s) > 0).sort(byDisc).slice(0, 4);

  const screens = [];
  const FABS =
    '<button class="fab pal" type="button" aria-label="Themes (the app’s look)" title="Themes (the app’s look)">' + ICON.palette + '</button><button class="fab add" type="button" aria-label="Add a set">' + ICON.plus + '</button>';

  function headerInner(ctx, cfg) {
    const extra = cfg.header ? cfg.header(ctx) : '';
    return (
      '<div class="in"><div class="logo"><span class="box">' + ICON.brick + '</span><b>Brick Tracker</b></div>' +
      '<div class="hsearch">' + ICON.search + 'Search sets...</div><span class="hsearch-ic">' + ICON.search + '</span>' +
      '<div class="hctl"><span class="sel">HUF &#9662;</span>' +
      '<button type="button" class="hbtn">' + ICON.bag + '<span class="t">Sources</span></button>' +
      '<button type="button" class="hbtn">' + ICON.book + '<span class="t">Magazines</span></button>' + extra +
      '<span class="bell">' + ICON.bell + '</span><span class="user"><span>Anna</span>' + ICON.out + '</span></div></div>'
    );
  }

  function drawModal(ctx) {
    const m = ctx.m, s = setOf(m.n), d = disc(s), eff = m.mode === 'own' ? m.val : S.global, ok = d >= eff && d > 0;
    ctx.root.querySelector('.modal .box').innerHTML =
      '<h4>Deal percentage</h4><p class="sub">' + esc(s.name) + ' &middot; #' + s.n + '</p>' +
      '<label class="opt"><input type="radio" name="mm" data-act="m-mode" data-v="global"' + (m.mode === 'global' ? ' checked' : '') + '> Use the global percentage <b>' + S.global + '%</b></label>' +
      '<label class="opt"><input type="radio" name="mm" data-act="m-mode" data-v="own"' + (m.mode === 'own' ? ' checked' : '') + '> This set only: ' +
      '<span class="step' + (m.mode === 'own' ? ' own' : '') + '"><button type="button" data-act="m-step" data-d="-1" aria-label="Lower">&minus;</button><input type="number" min="1" max="90" value="' + m.val + '" data-m-in aria-label="Own percentage"><span>%</span><button type="button" data-act="m-step" data-d="1" aria-label="Higher">+</button></span></label>' +
      '<p class="hint' + (ok ? ' ok' : '') + '" data-m-hint>' + hintText(s, d, eff, ok) + '</p>' +
      '<div class="mbtns"><button type="button" data-act="m-cancel">Cancel</button><button type="button" class="go" data-act="m-save">Save</button></div>';
  }
  const hintText = (s, d, eff, ok) =>
    'Now ' + d.toFixed(1) + '% below lego.com. At ' + eff + '% this set ' + (ok ? 'shows in Deals.' : 'stays out of Deals.') + ' The global percentage is not changed.';

  function mount(root, cfg) {
    const phone = root.classList.contains('phone');
    const ctx = { root, phone, ui: Object.assign({}, cfg.ui), m: null };
    root.innerHTML =
      '<div class="app"><header class="hdr"></header><main class="mn"></main></div><div class="bottom"></div>' + FABS +
      '<div class="toast" role="status"></div><div class="modal"><div class="box"></div></div><div class="sheetbg"><div class="sheet"></div></div>';
    const q = (s) => root.querySelector(s);
    const app = q('.app'), hdr = q('.hdr'), mn = q('.mn'), bot = q('.bottom'), toastEl = q('.toast'), modal = q('.modal'), sheetBg = q('.sheetbg'), sheetEl = q('.sheet');
    ctx.redraw = () => {
      const y = app.scrollTop;
      hdr.innerHTML = headerInner(ctx, cfg);
      mn.innerHTML = cfg.main(ctx);
      bot.innerHTML = phone && cfg.bottom ? cfg.bottom(ctx) : '';
      if (cfg.after) cfg.after(ctx);
      app.scrollTop = y;
    };
    let tt;
    ctx.toast = (msg) => {
      toastEl.textContent = msg;
      toastEl.style.display = 'block';
      clearTimeout(tt);
      tt = setTimeout(() => (toastEl.style.display = 'none'), 2800);
    };
    ctx.sheet = (html) => {
      if (html == null) sheetBg.classList.remove('open');
      else { sheetEl.innerHTML = html; sheetBg.classList.add('open'); }
    };
    ctx.open = (n) => {
      const s = setOf(n);
      ctx.m = { n, mode: hasOwn(s) ? 'own' : 'global', val: hasOwn(s) ? S.own[n] : S.global };
      drawModal(ctx);
      modal.classList.add('open');
    };
    ctx.scrollTop = () => (app.scrollTop = 0);
    const setOwn = (n, v) => {
      if (v == null) delete S.own[n]; else S.own[n] = clamp(v);
      changed();
    };
    root.addEventListener('click', (e) => {
      if (e.target === sheetBg) return ctx.sheet(null);
      const el = e.target.closest('[data-act]');
      if (!el) return;
      const a = el.dataset.act, n = el.dataset.n, d = Number(el.dataset.d || 0);
      if (a === 'tab') { ctx.ui.tab = el.dataset.tab; ctx.ui.view = null; ctx.sheet(null); ctx.redraw(); ctx.scrollTop(); }
      else if (a === 'line') { ctx.ui.line = el.dataset.k || null; ctx.ui.menu = false; ctx.sheet(null); ctx.redraw(); }
      else if (a === 'sheet-close') ctx.sheet(null);
      else if (a === 'g-step') { S.global = clamp(S.global + d); changed(); }
      else if (a === 'own-open') ctx.open(n);
      else if (a === 'own-clear') { setOwn(n, null); ctx.toast('#' + n + ' follows the global ' + S.global + '% again.'); }
      else if (a === 'row-step') { const s = setOf(n); setOwn(n, thr(s) + d); }
      else if (a === 'm-mode') { ctx.m.mode = el.dataset.v; drawModal(ctx); }
      else if (a === 'm-step') { ctx.m.mode = 'own'; ctx.m.val = clamp(ctx.m.val + d); drawModal(ctx); }
      else if (a === 'm-cancel') modal.classList.remove('open');
      else if (a === 'm-save') {
        const m = ctx.m;
        modal.classList.remove('open');
        if (m.mode === 'own') { setOwn(m.n, m.val); ctx.toast('Saved: #' + m.n + ' now uses its own ' + m.val + '%.'); }
        else { setOwn(m.n, null); ctx.toast('Saved: #' + m.n + ' follows the global ' + S.global + '%.'); }
      }
      else if (cfg.act) cfg.act(a, el, ctx, e);
    });
    root.addEventListener('change', (e) => {
      const t = e.target;
      if (t.matches('[data-g]')) { S.global = clamp(t.value); changed(); }
      else if (t.matches('[data-own-in]')) { const v = String(t.value).trim(); const s = setOf(t.dataset.ownIn); if (v === '' ) setOwn(s.n, null); else setOwn(s.n, v); }
      else if (t.matches('[data-m-in]')) { ctx.m.mode = 'own'; ctx.m.val = clamp(t.value); drawModal(ctx); }
      else if (cfg.change) cfg.change(t, ctx);
    });
    root.addEventListener('input', (e) => {
      if (e.target.matches('[data-m-in]')) {
        const s = setOf(ctx.m.n), v = clamp(e.target.value), d = disc(s), ok = d >= v && d > 0;
        ctx.m.val = v;
        const h = modal.querySelector('[data-m-hint]');
        h.className = 'hint' + (ok ? ' ok' : '');
        h.innerHTML = hintText(s, d, v, ok);
      }
      else if (cfg.input) cfg.input(e.target, ctx);
    });
    q('.fab.add').addEventListener('click', () => ctx.toast('Mock: the add form would open here.'));
    q('.fab.pal').addEventListener('click', () => ctx.toast('Mock: this is the Themes switcher for the app’s look, a different thing from the product line.'));
    screens.push(ctx);
    ctx.redraw();
    return ctx;
  }
  function changed() { screens.forEach((c) => c.redraw()); }

  // Page-level buttons that drive the drawn percentage (so each screen can be tried quickly).
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-set-global],[data-reset-own]');
    if (!b) return;
    if (b.dataset.setGlobal) S.global = clamp(b.dataset.setGlobal);
    if (b.hasAttribute('data-reset-own')) S.own = JSON.parse(OWN0);
    changed();
  });

  return { esc, fmt, LINES, SETS, S, lineOf, setOf, disc, thr, hasOwn, isDeal, visible, counts, lineCount, near, byDisc, ICON, brick, lineChip, pctChip, stepper, miniStep, card, seg, bottom, toolbar, rightPills, stats, globalStep, mount, changed, sum };
})();
