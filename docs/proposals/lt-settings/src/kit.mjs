// Shared pieces of the LT.PHONE.SETTINGS.DESIGN proposal pages: the app's look (App.tsx, SetCard.tsx,
// StatusFilterBar.tsx, Modal.tsx as they draw it today), icons, the header builder, the settings
// building blocks and the page shell. build.mjs turns this and the four choices into plain HTML pages
// (inline CSS and script, no outside files).

const P = {
  gear: '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  tag: '<path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z"/><circle cx="7.5" cy="7.5" r=".5" fill="currentColor"/>',
  book: '<path d="M12 7v14"/><path d="M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z"/>',
  bag: '<path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/>',
  out: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  right: '<path d="m9 18 6-6-6-6"/>',
  left: '<path d="m15 18-6-6 6-6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  palette: '<path d="M12 22a1 1 0 0 1 0-20 10 9 0 0 1 10 9 5 5 0 0 1-5 5h-2.25a1.75 1.75 0 0 0-1.4 2.8l.3.4a1.75 1.75 0 0 1-1.4 2.8z"/><circle cx="13.5" cy="6.5" r=".5" fill="currentColor"/><circle cx="17.5" cy="10.5" r=".5" fill="currentColor"/><circle cx="6.5" cy="12.5" r=".5" fill="currentColor"/><circle cx="8.5" cy="7.5" r=".5" fill="currentColor"/>',
  money: '<rect width="20" height="12" x="2" y="6" rx="2"/><circle cx="12" cy="12" r="2"/><path d="M6 12h.01M18 12h.01"/>',
  db: '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14a9 3 0 0 0 18 0V5"/><path d="M3 12a9 3 0 0 0 18 0"/>',
  user: '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  cloud: '<path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/>',
  monitor: '<rect width="20" height="14" x="2" y="3" rx="2"/><path d="M8 21h8"/><path d="M12 17v4"/>',
  zap: '<path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z"/>',
  pct: '<path d="M19 5 5 19"/><circle cx="6.5" cy="6.5" r="2.5"/><circle cx="17.5" cy="17.5" r="2.5"/>',
  grid: '<rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/>',
  clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  bought: '<path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><path d="m9 11 3 3L22 4"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
  list: '<path d="M8 6h13"/><path d="M8 12h13"/><path d="M8 18h13"/><path d="M3 6h.01"/><path d="M3 12h.01"/><path d="M3 18h.01"/>',
};
export const ico = (n, s = 16) =>
  `<svg class="i" viewBox="0 0 24 24" style="--s:${s}px" aria-hidden="true">${P[n]}</svg>`;

const GHOST =
  '<svg viewBox="0 0 40 40" aria-hidden="true"><rect x="2" y="2" width="36" height="36" rx="9" fill="#212121"/><path d="M20 8c-6 0-10 4.5-10 10.5V31l3.3-2.6 3.2 2.6 3.5-2.6 3.5 2.6 3.2-2.6L30 31V18.5C30 12.5 26 8 20 8z" fill="#fff"/><circle cx="16" cy="18" r="2" fill="#212121"/><circle cx="24" cy="18" r="2" fill="#212121"/></svg>';

export const CURRENCIES = ['HUF', 'EUR', 'USD', 'GBP', 'CHF', 'PLN', 'CZK', 'DKK', 'SEK', 'NOK', 'RON', 'BGN', 'ISK'];

export const SOURCES = [
  { id: 'amazon', name: 'Amazon EU', url: 'https://www.amazon.de/s?k=lego+{setNumber}', cur: 'EUR', color: '#2563eb', kind: 'template' },
  { id: 'bricklink', name: 'BrickLink', url: 'https://www.bricklink.com/v2/catalog/catalogitem.page?S={setNumber}-1', cur: 'EUR', color: '#D4A017', kind: 'permanent' },
  { id: 'arukereso', name: 'Arukereso', url: 'https://www.arukereso.hu/CategorySearch.php?st={setNumber}', cur: 'HUF', color: '#10b981', kind: 'template' },
  { id: 'kocka', name: 'kocka.hu', url: 'https://kocka.hu/kezdolap', cur: 'HUF', color: '#e11d48', kind: 'builtin' },
  { id: 'kockaaruhaz', name: 'kockaaruhaz.hu', url: 'https://www.kockaaruhaz.hu/kereses?search_keywords={setNumber}', cur: 'HUF', color: '#f97316', kind: 'builtin' },
  { id: 'tesco', name: 'Tesco', url: 'https://bevasarlas.tesco.hu/shop/hu-HU/search?query={setNumber}', cur: 'HUF', color: '#7c3aed', kind: 'local' },
  { id: 'alza', name: 'alza.hu', url: 'https://www.alza.hu/jatekok/lego/18851136.htm', cur: 'HUF', color: '#0ea5e9', kind: 'local' },
];
export const KIND_TEXT = {
  template: 'Read from its URL template',
  permanent: 'Permanent',
  builtin: 'Built-in lookup',
  local: 'Built-in, local browser only',
};

export const CSS = `
:root{--yellow:#ffd500;--red:#e3000b;--blue:#006cb7;--deal:#dc2626;--own:#5b21b6;--ink:#212121}
*{box-sizing:border-box}
body{margin:0;font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:#f3f4f6 radial-gradient(#d1d5db 1px,transparent 1px);background-size:20px 20px;color:#111827}
button{font:inherit;cursor:pointer;color:inherit}
input,select,textarea{font:inherit}
a{color:var(--blue)}
svg.i{width:var(--s,16px);height:var(--s,16px);flex:none;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.page{max-width:1240px;margin:0 auto;padding:24px}

/* the proposal page around the screens */
.nav{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:18px}
.nav a{padding:6px 12px;border:2px solid #000;border-radius:8px;background:#fff;font-weight:900;font-size:12px;text-transform:uppercase;color:#111;text-decoration:none;box-shadow:3px 3px 0 #000}
.nav a.here{background:var(--yellow)}
.nav a.qs{background:var(--blue);color:#fff}
.nav span{font-size:11px;font-weight:900;text-transform:uppercase;color:#6b7280}
.panel{background:#fff;border:2px solid #000;border-radius:10px;box-shadow:4px 4px 0 #000;padding:16px 20px;margin-bottom:22px}
.panel h1{margin:0 0 6px;font-size:22px;font-weight:900;text-transform:uppercase;letter-spacing:-.01em}
.panel h2{margin:0 0 8px;font-size:15px;font-weight:900;text-transform:uppercase}
.panel p,.panel li{font-size:14px;color:#374151;line-height:1.5}
.panel p{margin:6px 0}.panel ul{margin:6px 0;padding-left:20px}
.panel .ab{display:inline-block;min-width:22px;text-align:center;font-weight:900;font-size:11px;padding:1px 6px;border:1.5px solid #000;border-radius:5px;background:var(--yellow);margin-right:4px}
.two{display:grid;grid-template-columns:1fr 1fr;gap:18px}
@media(max-width:900px){.two{grid-template-columns:1fr}}
.pros li::marker{color:#16a34a}.cons li::marker{color:#dc2626}
table.mv{width:100%;border-collapse:collapse;font-size:12.5px;margin:6px 0}
table.mv th{background:#000;color:#fff;text-align:left;padding:6px 8px;font-size:10px;text-transform:uppercase}
table.mv td{border-top:1px solid #e5e7eb;padding:7px 8px;vertical-align:top;line-height:1.4}
table.mv td:first-child{font-weight:800;white-space:nowrap}
table.mv .mvd{background:#fffbeb}
@media(max-width:700px){table.mv{display:block;overflow-x:auto}}
figure{margin:0 0 26px}
figcaption{font-size:11px;font-weight:900;text-transform:uppercase;color:#6b7280;margin:0 0 8px;letter-spacing:.04em}
figcaption em{font-style:normal;color:var(--blue)}
.figs{display:flex;flex-wrap:wrap;gap:28px;align-items:flex-start}
.strip{border:3px solid #000;border-radius:10px;overflow:hidden;box-shadow:4px 4px 0 #000;background:#fff;margin-bottom:12px}
.strip.ph{width:390px;max-width:100%}
.pairs{display:flex;flex-wrap:wrap;gap:0 28px;align-items:flex-start}
.tag-b{display:inline-block;font-size:10px;font-weight:900;text-transform:uppercase;padding:1px 6px;border-radius:4px;background:#e5e7eb;margin-right:6px}
.tag-a{background:var(--yellow)}

/* screens */
.screen{position:relative;border:3px solid #000;border-radius:12px;overflow:hidden;box-shadow:6px 6px 0 #000;background:#f3f4f6 radial-gradient(#d1d5db 1px,transparent 1px);background-size:20px 20px}
.screen.pc{height:640px;width:100%}
.screen.phone{width:390px;max-width:100%;height:800px;border-radius:30px;border-width:6px}
.pane{position:absolute;inset:0;display:none}
.pane.on{display:flex;flex-direction:column}
.scroll{flex:1;min-height:0;overflow:auto}
.ov{position:absolute;inset:0;display:none;z-index:90}
.ov.open{display:block}
.scrim{position:absolute;inset:0;background:rgba(0,0,0,.45)}
.sheet{position:absolute;left:0;right:0;bottom:0;max-height:90%;overflow:auto;background:#fff;border-top:4px solid #000;border-radius:18px 18px 0 0;padding:14px 14px 24px}
.sheet.full{top:26px;max-height:none}
.dlg{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:min(560px,94%);max-height:94%;overflow:auto;background:#fff;border:4px solid #000;border-radius:16px;padding:18px;box-shadow:0 25px 50px -12px rgba(0,0,0,.4)}
.drawer{position:absolute;right:0;top:0;bottom:0;width:min(480px,92%);overflow:auto;background:#fff;border-left:4px solid #000;padding:18px}
.drop{position:absolute;right:14px;top:62px;width:240px;background:#fff;border:3px solid #000;border-radius:12px;box-shadow:4px 4px 0 #000;padding:6px;z-index:95}

/* the app header as App.tsx draws it */
.hdr{background:var(--yellow);border-bottom:4px solid #000;padding:12px 18px;position:sticky;top:0;z-index:40;box-shadow:0 4px 6px rgba(0,0,0,.1)}
.hin{display:flex;align-items:center;justify-content:space-between;gap:12px;max-width:1152px;margin:0 auto}
.logo{display:flex;align-items:center;gap:10px;flex:none}
.logo .gh{width:40px;height:40px;display:flex;filter:drop-shadow(2px 2px 0 #000)}
.logo .gh svg{width:40px;height:40px}
.logo b{font-size:22px;font-weight:900;text-transform:uppercase;letter-spacing:-.04em}
.hsearch{flex:1;max-width:380px;display:flex;align-items:center;gap:8px;background:#fff;border:2px solid #000;border-radius:8px;height:36px;padding:0 10px;box-shadow:3px 3px 0 #000;color:#6b7280;font-weight:700;font-size:13px;white-space:nowrap;overflow:hidden;margin:0 12px}
.sbtn{display:flex;padding:7px;background:#fff;border:2px solid #000;border-radius:8px;box-shadow:2px 2px 0 #000}
.hctl{display:flex;align-items:center;gap:8px;flex:0 1 auto;min-width:0}
.hctl>.hbtn,.hctl>.bell,.hctl>.user,.hctl>.avatar,.hctl>.chip{flex:none}
.sel{padding:5px 8px;background:#f3f4f6;border:2px solid #000;border-radius:4px;font-weight:900;font-size:10px;text-transform:uppercase;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;flex:0 1 auto}
.hbtn{position:relative;padding:6px 10px;background:#000;color:#fff;border:0;border-radius:4px;font-weight:900;font-size:10px;text-transform:uppercase;display:flex;gap:6px;align-items:center;white-space:nowrap}
.hbtn.red{background:var(--red)}
.hbtn.on{outline:2px solid #000;outline-offset:1px;background:var(--red)}
.hbtn.hl{box-shadow:0 0 0 3px #fff,0 0 0 5px var(--blue)}
.bdg{display:inline-block;min-width:18px;padding:0 5px;border-radius:999px;background:#fff;color:var(--red);font-size:10px;line-height:17px;text-align:center}
.bell{position:relative;display:flex;padding:6px;background:none;border:0}
.bell .bd{position:absolute;right:4px;top:4px;width:9px;height:9px;border-radius:50%;background:var(--red);border:2px solid var(--yellow)}
.user{display:flex;align-items:center;gap:6px;font-weight:900;font-size:12px;text-transform:uppercase;background:none;border:0;padding:6px}
.avatar{width:34px;height:34px;border-radius:50%;background:#000;color:#fff;border:2px solid #000;font-weight:900;font-size:14px;display:flex;align-items:center;justify-content:center;box-shadow:2px 2px 0 rgba(0,0,0,.35)}
.avatar.hl{box-shadow:0 0 0 3px #fff,0 0 0 5px var(--blue)}
.chip{display:flex;align-items:center;gap:6px;background:#fff;border:2px solid #000;border-radius:999px;padding:4px 10px 4px 8px;font-weight:900;font-size:11px;text-transform:uppercase;box-shadow:2px 2px 0 #000;white-space:nowrap}
.chip .dot{width:10px;height:10px;border-radius:50%;background:#22c55e;border:1.5px solid #000;flex:none}
.chip.on{background:#000;color:#fff}
.chip.hl{box-shadow:0 0 0 3px #fff,0 0 0 5px var(--blue)}
.phone .logo b,.phone .hsearch,.phone .hbtn .t,.phone .user .nm,.phone .chip .ct{display:none}
.phone .hdr{padding:10px 10px}.phone .hctl{gap:3px}.phone .hbtn{padding:8px 8px}.phone .sel{padding:6px 5px;font-size:9px}
.phone .hin{gap:6px}
.phone .sp{flex:1}
.sp{flex:1}

/* the list pages */
.mn{padding:20px 24px 40px;max-width:1152px;margin:0 auto}
.phone .mn{padding:12px 12px 110px}
.bar{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;margin-bottom:14px}
.seg{display:flex;gap:6px;padding:4px;background:#fff;border:2px solid #000;border-radius:8px;box-shadow:4px 4px 0 #000}
.seg span{padding:6px 14px;font-size:12px;font-weight:900;text-transform:uppercase;border-radius:4px;color:#6b7280;white-space:nowrap}
.seg .on{background:var(--blue);color:#fff}
.seg .c{display:inline-block;min-width:18px;margin-left:6px;padding:0 5px;border-radius:999px;background:rgba(0,0,0,.14);font-size:10px;line-height:16px}
.pill{padding:7px 12px;font-size:12px;font-weight:900;text-transform:uppercase;border-radius:8px;border:2px solid #000;box-shadow:3px 3px 0 #000;background:#fff;display:inline-flex;gap:6px;align-items:center;white-space:nowrap}
.strip-svc{background:#fff;border:2px solid #000;border-radius:8px;padding:6px 10px;box-shadow:2px 2px 0 #000;font-size:12px;font-weight:700;margin-bottom:14px;display:flex;justify-content:space-between;gap:8px;align-items:center}
.strip-svc b{font-size:10px;text-transform:uppercase;border:2px solid #000;border-radius:6px;padding:2px 8px;background:#fff}
.cards{display:grid;grid-template-columns:1fr 1fr;gap:18px}
.phone .cards{grid-template-columns:1fr;gap:14px}
.card{background:#fff;border-radius:8px;border:4px solid var(--yellow);box-shadow:0 10px 15px -3px rgba(0,0,0,.1);display:flex;overflow:hidden;position:relative}
.card.purchased{border-color:#22c55e}
.card .img{width:104px;min-width:104px;min-height:112px;display:flex;align-items:center;justify-content:center;border-right:1px solid #f3f4f6;position:relative}
.phone .card .img{width:84px;min-width:84px}
.card .img svg{width:64px;height:64px}
.prio{position:absolute;top:6px;left:6px;padding:3px 7px;border-radius:4px;font-size:9px;font-weight:900;text-transform:uppercase;color:#fff}
.prio.high{background:#ef4444}.prio.medium{background:#fb923c}.prio.low{background:#9ca3af}
.card .body{flex:1;padding:10px 12px;min-width:0;display:flex;flex-direction:column;justify-content:space-between;gap:7px}
.card h3{margin:0;font-size:14px;line-height:1.15;font-weight:900;text-transform:uppercase}
.card .num{font-size:12px;font-weight:700;color:#3b82f6;margin-top:3px}
.lt{display:inline-flex;align-items:center;gap:5px;font-size:10px;font-weight:900;padding:2px 8px;border-radius:999px;border:1.5px solid #000;background:#fff;white-space:nowrap;margin-top:6px}
.prs{display:flex;gap:14px;flex-wrap:wrap;padding-top:7px;border-top:1px solid #f3f4f6}
.lbl{font-size:9px;text-transform:uppercase;font-weight:900;color:#9ca3af;letter-spacing:.05em}
.price{font-size:13px;font-weight:900;color:var(--blue)}
.price.low{color:#15803d}
.fab{position:absolute;right:14px;bottom:92px;width:44px;height:44px;border-radius:50%;background:var(--red);color:#fff;border:2px solid #000;box-shadow:4px 4px 0 #000;display:flex;align-items:center;justify-content:center;z-index:45}
.fab.pal{bottom:146px;background:#fff;color:var(--blue)}
.pc .fab{bottom:18px;right:18px}.pc .fab.pal{bottom:72px}
.bbar{position:absolute;left:0;right:0;bottom:0;z-index:50;display:flex;gap:4px;padding:4px 6px 14px;background:#fff;border-top:4px solid #000;box-shadow:0 -4px 8px rgba(0,0,0,.12)}
.bbar span{flex:1;min-width:0;min-height:48px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;border-radius:8px;border:2px solid transparent;font-weight:900;text-transform:uppercase;font-size:10px;color:#4b5563}
.bbar .on{border-color:#000;background:var(--blue);color:#fff}

/* the settings pages (new) */
.pg{padding:14px 14px 28px;max-width:820px;margin:0 auto}
.pc .pg{padding:22px 28px 40px}
.ptitle{display:flex;align-items:center;gap:10px;margin:0 0 12px}
.ptitle h2{margin:0;font-size:24px;font-weight:900;text-transform:uppercase;letter-spacing:-.02em}
.ptitle .sp{flex:1}
.backl{display:inline-flex;align-items:center;gap:4px;font-size:11px;font-weight:900;text-transform:uppercase;background:#fff;border:2px solid #000;border-radius:8px;padding:5px 9px;box-shadow:2px 2px 0 #000}
.jump{display:flex;gap:6px;overflow:auto;margin:0 0 14px;padding-bottom:2px}
.jump span{flex:none;padding:5px 10px;border:2px solid #000;border-radius:999px;background:#fff;font-size:11px;font-weight:900;text-transform:uppercase}
.sc{background:#fff;border:4px solid #000;border-radius:14px;box-shadow:4px 4px 0 #000;padding:14px;margin-bottom:16px}
.phone .sc{padding:12px}
.sc h3{margin:0 0 4px;font-size:15px;font-weight:900;text-transform:uppercase;display:flex;gap:8px;align-items:center}
.sc h3 .i{color:var(--blue)}
.sc h3 .btn .i{color:inherit}
.sc>p,.sc .sub{font-size:12px;font-weight:700;color:#4b5563;margin:2px 0 10px;line-height:1.45}
.sc .sub code,.sc p code,.lead code{background:#f3f4f6;border-radius:4px;padding:0 4px;font-size:11px}
.cols2{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.25fr);gap:18px;align-items:start}
.fl{margin-bottom:8px}
.fl>span{display:block;font-size:10px;font-weight:900;text-transform:uppercase;color:#6b7280;margin-bottom:3px}
.fi{width:100%;background:#fff;border:1px solid #000;padding:7px 8px;border-radius:5px;font-size:13px;font-weight:700;display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.fi.mono{font-family:ui-monospace,Consolas,monospace;font-size:11.5px;font-weight:500}
.fi.off{background:#f3f4f6;color:#6b7280}
.g2{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.fsel{width:100%;padding:8px 10px;border:2px solid #000;border-radius:6px;background:#f3f4f6;font-weight:900;font-size:12px;text-transform:uppercase}
.colr{display:flex;gap:6px;align-items:center}
.colr i{display:block;width:44px;height:32px;border:1px solid #000;border-radius:5px;flex:none}
.dl{display:grid;grid-template-columns:auto 1fr;gap:3px 14px;font-size:12px;margin:10px 0 0}
.dl b{font-weight:800}
.dl code{font-size:11px}
.okdot{display:inline-block;width:9px;height:9px;border-radius:50%;background:#22c55e;border:1.5px solid #000;margin-right:5px}
.rcs{display:grid;gap:8px}
.rc{display:grid;grid-template-columns:34px 1fr 22px;gap:10px;align-items:center;text-align:left;border:2px solid #000;background:#fff;border-radius:10px;padding:10px}
.rc .ri{width:34px;height:34px;border-radius:8px;background:#f3f4f6;border:2px solid #000;display:flex;align-items:center;justify-content:center}
.rc b{display:block;font-size:13px;font-weight:900;text-transform:uppercase}
.rc small{display:block;font-size:11.5px;font-weight:600;color:#4b5563;line-height:1.35;margin-top:1px}
.rc .ck{width:22px;height:22px;border-radius:50%;border:2px solid #000;display:flex;align-items:center;justify-content:center;color:transparent}
.rc.on{background:#fff9c2;box-shadow:3px 3px 0 #000}
.rc.on .ck{background:#000;color:#fff}
.cg{display:flex;flex-wrap:wrap;gap:6px}
.cg button{padding:7px 11px;border:2px solid #000;border-radius:999px;background:#fff;font-weight:900;font-size:12px}
.cg button.on{background:#000;color:#fff;box-shadow:2px 2px 0 var(--yellow)}
.step{display:inline-flex;align-items:center;border:2px solid #000;border-radius:8px;overflow:hidden;background:#fff}
.step button{width:34px;height:34px;border:0;background:#f3f4f6;font-weight:900;font-size:18px}
.step b{min-width:54px;height:34px;display:flex;align-items:center;justify-content:center;font-size:16px;font-weight:900;border-left:2px solid #000;border-right:2px solid #000}
.step span{padding:0 10px;font-weight:900;font-size:13px}
.note{font-size:11.5px;font-weight:700;color:#92400e;background:#fef3c7;border-radius:6px;padding:6px 8px;margin:8px 0 0;line-height:1.4}
.note.ok{color:#166534;background:#dcfce7}
.btn{padding:9px 14px;border:2px solid #000;border-radius:8px;font-weight:900;text-transform:uppercase;font-size:12px;background:#fff;box-shadow:3px 3px 0 #000;display:inline-flex;gap:6px;align-items:center;justify-content:center}
.btn.go{background:var(--blue);color:#fff}
.btn.red{background:#fff;color:var(--red)}
.btn.wide{width:100%}
.btn.flat{box-shadow:none}
.addrow{width:100%;padding:11px;border:2px dashed #9ca3af;border-radius:10px;background:#fff;color:#6b7280;font-weight:900;text-transform:uppercase;font-size:12px;display:flex;gap:6px;align-items:center;justify-content:center}
.foot2{display:flex;justify-content:space-between;align-items:center;gap:10px;margin-top:10px}
.lnk{background:none;border:0;padding:0;color:#6b7280;font-weight:900;font-size:11px;text-transform:uppercase;text-decoration:underline}
.scard{background:#f9fafb;border:2px solid #000;border-radius:10px;padding:11px;margin-bottom:10px;position:relative}
.scard .perm{position:absolute;right:9px;top:8px;font-size:9px;font-weight:900;text-transform:uppercase;color:#9ca3af}
.bi{font-size:10px;font-weight:800;color:#6b7280;margin:6px 0 0;line-height:1.4}
.teach{margin-top:8px;border:1.5px dashed #6b7280;border-radius:8px;padding:7px 9px;font-size:11px;font-weight:700;color:#374151;display:flex;gap:8px;align-items:center;justify-content:space-between}
.teach b{border:2px solid #000;border-radius:6px;padding:2px 8px;font-size:10px;text-transform:uppercase;background:#fff;flex:none}
.dotc{display:inline-block;width:12px;height:12px;border-radius:50%;border:2px solid #000;flex:none}
.tg{display:inline-block;font-size:9px;font-weight:900;text-transform:uppercase;padding:2px 6px;border-radius:999px;border:1.5px solid #000;background:#fff;white-space:nowrap}
.tg.loc{background:#ede9fe;border-color:var(--own);color:var(--own)}
.tg.pm{background:#e5e7eb}
details.acc{border:2px solid #000;border-radius:10px;background:#fff;margin-bottom:8px;overflow:hidden}
details.acc>summary{list-style:none;display:flex;align-items:center;gap:8px;padding:10px 11px;font-size:13px;font-weight:900;cursor:pointer}
details.acc>summary::-webkit-details-marker{display:none}
details.acc>summary .sp{flex:1}
details.acc>summary .ch{transition:transform .15s}
details.acc[open]>summary .ch{transform:rotate(180deg)}
details.acc[open]>summary{background:#fff9c2;border-bottom:2px solid #000}
details.acc .ab2{padding:11px;background:#f9fafb}
details.acc.big>summary{font-size:14px;text-transform:uppercase;padding:13px 12px}
details.acc.big>summary small{display:block;font-size:11px;font-weight:700;color:#4b5563;text-transform:none;margin-top:1px}
.lst{background:#fff;border:3px solid #000;border-radius:12px;overflow:hidden;box-shadow:3px 3px 0 #000;margin-bottom:16px}
.lh{font-size:10px;font-weight:900;text-transform:uppercase;color:#6b7280;margin:14px 4px 6px;letter-spacing:.05em}
.lrow{display:flex;align-items:center;gap:10px;padding:13px 12px;border-bottom:1px solid #e5e7eb;font-size:14px;font-weight:800;background:#fff;width:100%;border-left:0;border-right:0;border-top:0;text-align:left}
.lrow:last-child{border-bottom:0}
.lrow .ri{width:30px;height:30px;border-radius:8px;border:2px solid #000;background:var(--yellow);display:flex;align-items:center;justify-content:center;flex:none}
.lrow .v{margin-left:auto;font-size:12px;font-weight:800;color:#6b7280;text-align:right;white-space:nowrap}
.lrow .i.ch{color:#9ca3af}
.lrow.sel2{background:#fff9c2}
.lrow small{display:block;font-size:11px;font-weight:600;color:#6b7280;margin-top:1px;white-space:normal}
.lrow .t2{min-width:0}
.tbar{display:flex;align-items:center;gap:8px;padding:10px 12px;background:var(--yellow);border-bottom:4px solid #000}
.tbar h2{margin:0;font-size:16px;font-weight:900;text-transform:uppercase;flex:1;text-align:center}
.tbar .sp2{width:60px;flex:none}
.tbar .backl{background:#fff}
.split{display:grid;grid-template-columns:240px minmax(0,1fr);height:100%}
.split .rail{border-right:4px solid #000;background:#fff;overflow:auto}
.split .rail .lrow{font-size:13px}
.split .main{overflow:auto;padding:20px 24px}
.mi{display:flex;align-items:center;gap:10px;padding:11px 10px;border-radius:8px;font-size:14px;font-weight:800;width:100%;background:none;border:0;text-align:left}
.mi:hover{background:#f3f4f6}
.mi .i{color:#4b5563}
.mi.dg{color:var(--red)}.mi.dg .i{color:var(--red)}
.mi .bdg{margin-left:auto;background:var(--red);color:#fff}
.mh{display:flex;align-items:center;gap:10px;padding:6px 10px 12px;border-bottom:2px solid #e5e7eb;margin-bottom:6px}
.mh .avatar{flex:none}
.mh small{display:block;font-size:11px;font-weight:700;color:#6b7280}
table.tb{width:100%;border-collapse:collapse;font-size:12.5px}
table.tb th{background:#000;color:#fff;text-align:left;padding:7px 9px;font-size:10px;text-transform:uppercase}
table.tb td{border-top:1px solid #e5e7eb;padding:9px;vertical-align:middle}
table.tb td b{font-weight:900}
.stat{display:flex;align-items:center;gap:10px;background:#dcfce7;border:3px solid #000;border-radius:12px;padding:10px 12px;margin-bottom:14px;font-size:12.5px;font-weight:700;line-height:1.4}
.stat .okdot{width:14px;height:14px;margin:0;flex:none}
.stat b{font-weight:900}
.acct{display:flex;align-items:center;gap:12px}
.acct .avatar{flex:none}
.acct .who{flex:1;font-size:13px;font-weight:800;line-height:1.3}
.acct small{display:block;font-size:11px;font-weight:600;color:#6b7280}
.sheetx{display:flex;align-items:center;margin-bottom:8px}
.sheetx h4{margin:0;font-size:17px;font-weight:900;text-transform:uppercase;flex:1}
.sheetx .xb{background:none;border:0;padding:4px}
.donebar{position:sticky;bottom:-24px;margin:12px -14px -24px;padding:10px 14px 18px;background:#fff;border-top:2px solid #e5e7eb;display:flex;gap:8px}
.donebar .btn{flex:1}
.lead{font-size:12px;font-weight:700;color:#4b5563;margin:0 0 10px;line-height:1.45}
.pg.wb{padding-bottom:110px}
.g3{display:grid;grid-template-columns:minmax(0,1.5fr) minmax(0,1fr) minmax(0,.9fr);gap:16px;align-items:start}
.g3 .sc,.cols2 .sc{margin-bottom:16px}
.lrow .ck2{margin-left:8px;color:transparent}
.lrow.on{background:#fff9c2}
.lrow.on .ck2{color:var(--blue)}
.lrow .v2{font-size:11.5px;font-weight:600;color:#6b7280;margin-left:auto}
.lrow.dgr{color:var(--red)}
.tbl{overflow:auto}
table.tb .url{font-family:ui-monospace,Consolas,monospace;font-size:11px;max-width:300px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mini{padding:4px 10px;font-size:11px;box-shadow:2px 2px 0 #000}
.try{font-size:12px;font-weight:700;color:#6b7280;margin:8px 0 0}
.try b{color:var(--blue)}

/* the questions page */
.q{padding:14px 0;border-bottom:1px solid #e5e7eb}
.q:last-of-type{border-bottom:0}
.q h3{margin:0 0 4px;font-size:14px;font-weight:900}
.q .why{font-size:12px;color:#6b7280;margin:0 0 8px;line-height:1.45}
.q label.opt{display:flex;gap:8px;align-items:flex-start;font-weight:600;color:#1f2937;padding:3px 0;font-size:13px;cursor:pointer}
.q label.opt input{margin-top:3px}
.q .cl{display:block;font-size:11px;font-weight:800;color:#6b7280;margin-top:8px;text-transform:uppercase;letter-spacing:.04em}
.q textarea,#extra{display:block;width:100%;min-height:56px;margin-top:4px;border:2px solid #000;border-radius:8px;padding:8px;font-size:13px;resize:vertical}
.actions{display:flex;gap:10px;margin-top:14px;flex-wrap:wrap;align-items:center}
.actions button{padding:9px 14px;border:2px solid #000;border-radius:8px;font-weight:900;text-transform:uppercase;font-size:12px;box-shadow:3px 3px 0 #000;background:var(--blue);color:#fff}
.actions .done{font-size:12px;font-weight:800;color:#166534}
pre#out{white-space:pre-wrap;background:#f9fafb;border:1px dashed #9ca3af;border-radius:8px;padding:10px 12px;font:12px/1.45 ui-monospace,Consolas,monospace;margin-top:12px;color:#374151}
.picks{display:grid;grid-template-columns:repeat(4,1fr);gap:14px}
@media(max-width:1000px){.picks{grid-template-columns:1fr 1fr}}
@media(max-width:560px){.picks{grid-template-columns:1fr}}
.pickc{display:block;border:3px solid #000;border-radius:12px;background:#fff;box-shadow:4px 4px 0 #000;padding:12px 14px;text-decoration:none;color:inherit}
.pickc:hover{background:#fff9c2}
.pickc .ab{display:inline-block;min-width:26px;text-align:center;font-weight:900;font-size:13px;padding:1px 7px;border:2px solid #000;border-radius:6px;background:var(--yellow);margin-right:6px}
.pickc h3{margin:0 0 6px;font-size:15px;font-weight:900;text-transform:uppercase}
.pickc p{margin:4px 0;font-size:12.5px;line-height:1.45;color:#374151;font-weight:600}
`;

export const JS = `
document.addEventListener('click', function (e) {
  var t = e.target;
  var go = t.closest('[data-go]');
  if (go) {
    var f = go.closest('[data-fig]');
    if (!f) return;
    f.querySelectorAll(':scope>.pane').forEach(function (p) { p.classList.toggle('on', p.dataset.pane === go.dataset.go); });
    f.querySelectorAll('.ov.open').forEach(function (o) { o.classList.remove('open'); });
    var on = f.querySelector(':scope>.pane.on .scroll'); if (on) on.scrollTop = 0;
    return;
  }
  var jp = t.closest('[data-jump]');
  if (jp) {
    var fj = jp.closest('[data-fig]');
    if (!fj) return;
    var sec = fj.querySelector('.pane.on [data-sec="' + jp.dataset.jump + '"]');
    if (sec) { var sc = sec.closest('.scroll'); sc.scrollTo({ top: sc.scrollTop + sec.getBoundingClientRect().top - sc.getBoundingClientRect().top - 70, behavior: 'smooth' }); }
    return;
  }
  var sh = t.closest('[data-show]');
  if (sh) { var fs = sh.closest('[data-fig]'); var o = fs && fs.querySelector('[data-ov="' + sh.dataset.show + '"]'); if (o) o.classList.add('open'); return; }
  var hd = t.closest('[data-hide]');
  if (hd && hd.closest('[data-fig]')) { hd.closest('[data-fig]').querySelectorAll('[data-ov="' + hd.dataset.hide + '"]').forEach(function (o) { o.classList.remove('open'); }); return; }
  var pk = t.closest('[data-pick] [data-v]');
  if (pk) {
    var g = pk.closest('[data-pick]');
    g.querySelectorAll('[data-v]').forEach(function (b) { b.classList.toggle('on', b === pk); });
    var fig = pk.closest('[data-fig]') || document;
    fig.querySelectorAll('[data-echo="' + g.dataset.pick + '"]').forEach(function (x) { x.textContent = pk.dataset.t || pk.dataset.v; });
    return;
  }
  var sb = t.closest('.step button');
  if (sb) {
    var s = sb.closest('.step');
    var v = Math.max(1, Math.min(90, parseInt(s.dataset.v, 10) + parseInt(sb.dataset.d, 10)));
    s.dataset.v = v; s.querySelector('b').textContent = v;
    (s.closest('[data-fig]') || document).querySelectorAll('[data-echo="deal"]').forEach(function (x) { x.textContent = v; });
  }
});
document.addEventListener('change', function (e) {
  var s = e.target.closest('select[data-echo-of]');
  if (s) (s.closest('[data-fig]') || document).querySelectorAll('[data-echo="' + s.dataset.echoOf + '"]').forEach(function (x) { x.textContent = s.value; });
});
`;

// ---------- the app, drawn ----------

const SETS = [
  { n: 'Millennium Falcon', num: '75192', th: 'Star Wars', c: '#9ca3af', prio: 'high', lego: '189 990 Ft', best: '159 990 Ft' },
  { n: 'Eiffel Tower', num: '10307', th: 'Icons', c: '#a78bfa', prio: 'medium', lego: '94 990 Ft', best: '89 990 Ft' },
  { n: 'Bonsai Tree', num: '10281', th: 'Icons', c: '#34d399', prio: 'low', paid: '18 490 Ft', purchased: true },
  { n: 'Land Rover Defender', num: '42110', th: 'Technic', c: '#f59e0b', prio: 'medium', lego: '71 990 Ft', best: '64 990 Ft' },
];
const brick = (c) =>
  `<svg viewBox="0 0 64 64" aria-hidden="true"><rect x="8" y="28" width="48" height="24" rx="3" fill="${c}" stroke="#000" stroke-width="3"/><rect x="14" y="18" width="13" height="10" rx="2" fill="${c}" stroke="#000" stroke-width="3"/><rect x="37" y="18" width="13" height="10" rx="2" fill="${c}" stroke="#000" stroke-width="3"/></svg>`;
const card = (s) => `<div class="card${s.purchased ? ' purchased' : ''}"><div class="img"><span class="prio ${s.prio}">${s.prio}</span>${brick(s.c)}</div><div class="body"><div><h3>${s.n}</h3><div class="num">${s.num}</div><span class="lt"><i class="okdot" style="margin:0;width:8px;height:8px;background:${s.c}"></i>${s.th}</span></div><div class="prs">${
  s.purchased
    ? `<div><div class="lbl">Paid</div><div class="price">${s.paid}</div></div>`
    : `<div><div class="lbl">lego.com</div><div class="price">${s.lego}</div></div><div><div class="lbl">Best</div><div class="price low">${s.best}</div></div>`
}</div></div></div>`;

/** Header items: a key, or [key, attributes, 'on' | 'hl']. */
const HI = {
  cur: (a) => `<button type="button" class="sel" ${a}>HUF</button>`,
  data: (a) => `<button type="button" class="sel" ${a}>Data: Auto</button>`,
  src: (a) => `<button type="button" class="hbtn" ${a}>${ico('bag', 14)}<span class="t">Sources</span></button>`,
  mag: (a, m) => `<button type="button" class="hbtn ${m}" ${a}>${ico('book', 14)}<span class="t">Magazines</span></button>`,
  deals: (a, m) => `<button type="button" class="hbtn red ${m}" ${a}>${ico('tag', 14)}<span class="t">Deals</span><span class="bdg">3</span></button>`,
  bell: (a) => `<button type="button" class="bell" ${a}>${ico('bell', 20)}<i class="bd"></i></button>`,
  out: (a) => `<button type="button" class="user" ${a}><span class="nm">Zoltan</span>${ico('out', 20)}</button>`,
  gear: (a, m) => `<button type="button" class="hbtn ${m}" aria-label="Settings" ${a}>${ico('gear', 15)}<span class="t">Settings</span></button>`,
  avatar: (a, m) => `<button type="button" class="avatar ${m}" aria-label="Account" ${a}>Z</button>`,
  chip: (a, m) => `<button type="button" class="chip ${m}" aria-label="Settings" ${a}><i class="dot"></i><span data-echo="cur">HUF</span><span class="ct">&middot; Firebase</span></button>`,
};
export function hdr(items, phone) {
  const search = items.includes('search');
  const html = items
    .filter((k) => k !== 'search')
    .map((it) => {
      const [k, a = '', m = ''] = Array.isArray(it) ? it : [it];
      return HI[k](a, m);
    })
    .join('');
  const sb = search ? (phone ? `<span class="sbtn">${ico('search', 18)}</span>` : `<span class="hsearch">${ico('search', 16)} Search sets, figures, registries</span>`) : '';
  return `<header class="hdr"><div class="hin"><span class="logo"><span class="gh">${GHOST}</span><b>Brick Tracker</b></span>${phone ? '<span class="sp"></span>' + sb : sb}<div class="hctl">${html}</div></div></header>`;
}
/** A header strip for the before and after rows. */
export const strip = (items, phone, cls = '') => `<div class="strip ${phone ? 'ph phone' : 'pc'} ${cls}">${hdr(items, phone)}</div>`;

export const TODAY_PHONE = ['search', 'cur', 'data', 'src', 'mag', 'deals', 'bell', 'out'];
export const TODAY_PC = ['search', 'cur', 'data', 'src', 'mag', 'deals', 'bell', 'out'];

/** The phone's bottom filter bar. `lit` names the lit cell (none in the Deals view); `go` makes a tap go to a pane. */
export const bottomBar = (lit = 'All', go = '') => {
  const cell = (label, ic) => `<span${label === lit ? ' class="on"' : ''}${go ? ` data-go="${go}"` : ''}>${ico(ic, 20)}${label}</span>`;
  return `<nav class="bbar" aria-hidden="true">${cell('All', 'grid')}${cell('Planned', 'clock')}${cell('Purchased', 'bought')}</nav>`;
};
const fabs = () => `<div class="fab pal">${ico('palette', 20)}</div><div class="fab">${ico('plus', 22)}</div>`;

/** The sets list as the main screen (the content under the header). */
export function listBody(phone) {
  const sets = phone ? SETS.slice(0, 3) : SETS;
  if (phone) return `<main class="mn">${sets.map(card).join('')}</main>`;
  return `<main class="mn"><div class="bar"><div class="seg"><span class="on">All<i class="c">64</i></span><span>Planned<i class="c">41</i></span><span>Purchased<i class="c">23</i></span></div><span class="pill">Sort: newest</span></div><div class="cards">${sets.map(card).join('')}</div></main>`;
}
/** A whole main-list pane: header, list, and on the phone the bottom filter bar and the two round buttons. */
export function mainPane(name, items, phone, extra = '', on = false) {
  return `<div class="pane${on ? ' on' : ''}" data-pane="${name}"><div class="scroll">${hdr(items, phone)}${listBody(phone)}</div>${fabs()}${phone ? bottomBar() : ''}${extra}</div>`;
}
export const phoneFrame = (id, panes) => `<div class="screen phone" data-fig="${id}">${panes}</div>`;
export const pcFrame = (id, panes) => `<div class="screen pc" data-fig="${id}">${panes}</div>`;

// ---------- the settings building blocks ----------

export const statusDl = () =>
  `<dl class="dl"><b>Sets</b><span>64</span><b>Prices refreshed</b><span>today 04:00</span><b>Connection</b><span>online</span><b>Firebase project</b><code>lego-tracker-demo</code><b>Version</b><code>Build 1f3c9ab, 31 Dec 2026</code></dl>`;
export const DATA_OPTS = [
  ['auto', 'Auto', 'zap', 'Firebase, and the desktop copy through Google Drive if Firebase fails, until Firebase is back.'],
  ['firebase', 'Firebase', 'cloud', 'Always read and write your sets in Firebase, live on every device you sign in on.'],
  ['desktop', 'Desktop copy', 'monitor', 'Read the copy your PC keeps, through your Google Drive. Changes reach the PC in batches.'],
];
export const dataSelect = () =>
  `<div class="fl"><span>Where your sets come from on this device</span><select class="fsel"><option>Auto</option><option>Firebase</option><option>Desktop copy</option></select></div>`;
export const dataCards = () =>
  `<div class="rcs" data-pick="data">${DATA_OPTS.map(([v, t, ic, d], i) => `<button type="button" class="rc${i === 0 ? ' on' : ''}" data-v="${v}" data-t="${t}"><span class="ri">${ico(ic, 18)}</span><span><b>${t}</b><small>${d}</small></span><span class="ck">${ico('check', 14)}</span></button>`).join('')}</div>`;
export const curSelect = () =>
  `<div class="fl"><span>Display currency</span><select class="fsel" data-echo-of="cur">${CURRENCIES.map((c) => `<option>${c}</option>`).join('')}</select></div>`;
export const curChips = () =>
  `<div class="cg" data-pick="cur">${CURRENCIES.map((c, i) => `<button type="button" data-v="${c}"${i === 0 ? ' class="on"' : ''}>${c}</button>`).join('')}</div>`;
export const stepper = (v = 20) =>
  `<span class="step" data-v="${v}"><button type="button" data-d="-1" aria-label="Lower">-</button><b>${v}</b><button type="button" data-d="1" aria-label="Raise">+</button><span>%</span></span>`;
export const dealText = () =>
  `A planned set is a deal when its lowest tracked price is at least <b data-echo="deal">20</b>% below lego.com. A set's own percentage (the pencil on its card) still wins for that set.`;

export const srcIntro = (phone) =>
  `Configure websites to search for market prices. Use <code>{setNumber}</code> in the URL template where the Lego set number should go. ${phone ? 'Gemini will scrape these URLs.' : 'The local service on this PC reads these pages with its own browser. Teach a new shop once, and it is remembered on every device.'}`;
const lockOf = (s) => s.kind !== 'template';
export function srcFields(s, phone, compact = false) {
  const off = lockOf(s) ? ' off' : '';
  const note =
    s.kind === 'builtin' || s.kind === 'local'
      ? `<p class="bi">Built-in lookup: prices come from the shop's own search, so this source needs no teaching.${s.kind === 'local' ? ' Only a local browser can read this shop; the website shows the price it last found.' : ''}</p>`
      : '';
  const teach =
    !phone && s.kind === 'template'
      ? `<div class="teach"><span>Teach this shop: the local browser learns where the price sits on a sample page.</span><b>Teach</b></div>`
      : '';
  return `<div class="g2"><div class="fl"><span>ID (short name)</span><i class="fi${off}">${s.id}</i></div><div class="fl"><span>Display name</span><i class="fi${off}">${s.name}</i></div></div><div class="fl"><span>URL template</span><i class="fi mono${off}">${s.url}</i></div><div class="g2"><div class="fl"><span>Currency</span><i class="fi${off}">${s.cur}</i></div><div class="fl"><span>Chart colour</span><div class="colr"><i style="background:${s.color}"></i><i class="fi mono off" style="flex:1">${s.color}</i></div></div></div>${compact ? '' : note}${teach}`;
}
const tagFor = (s) => (s.kind === 'permanent' ? '<span class="tg pm">Permanent</span>' : s.kind === 'local' ? '<span class="tg loc">Local browser</span>' : '');
/** A: the cards the Price Sources modal has today, moved as they are. */
export const srcCards = (phone) =>
  SOURCES.map((s) => `<div class="scard">${s.kind === 'permanent' ? '<span class="perm">Permanent</span>' : ''}${srcFields(s, phone)}</div>`).join('');
/** D: one collapsed row per source, opened one at a time by tapping. */
export const srcAcc = (phone, openFirst = true) =>
  SOURCES.map((s, i) => `<details class="acc"${openFirst && i === 0 ? ' open' : ''}><summary><i class="dotc" style="background:${s.color}"></i><span>${s.name}</span>${tagFor(s)}<span class="sp"></span><span class="tg">${s.cur}</span>${ico('down', 16).replace('class="i"', 'class="i ch"')}</summary><div class="ab2">${srcFields(s, phone)}</div></details>`).join('');
export const addReset = (phone) =>
  `<button type="button" class="addrow">${ico('plus', 15)} Add price source (7 of 15)</button><div class="foot2"><button type="button" class="lnk">Reset defaults</button>${phone ? '' : '<span class="bi" style="margin:0">Teaching needs the local service</span>'}</div>`;

/** The page shell. `nav` marks the current page. */
export function shell({ title, current, body, answers = false, script = '' }) {
  const links = [
    ['a.html', 'A Gear, one page'],
    ['b.html', 'B Account menu, drill-in'],
    ['c.html', 'C Status chip, tiles'],
    ['d.html', 'D Settings sheet'],
  ];
  const nav = `<nav class="nav"><span>Brick Tracker: Settings page</span>${links.map(([h, t]) => `<a href="${h}"${current === h ? ' class="here"' : ''}>${t}</a>`).join('')}<a href="index.html" class="qs${current === 'index.html' ? ' here' : ''}">Questions and your answers</a></nav>`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} | Settings page | Brick Tracker</title>
<style>${CSS}</style>
</head>
<body>
<div class="page">
${nav}
${body}
</div>
<script>${JS}${script}</script>
</body>
</html>
`;
}
