// Choice A: "Gear, one page". A gear button replaces the currency and data selects, Sources and Sign out;
// Settings is a view of its own (like Magazines and Deals), one scrolling page.
import { ico, hdr, mainPane, phoneFrame, pcFrame, dataSelect, curSelect, stepper, dealText, srcIntro, srcCards, addReset, statusDl } from './kit.mjs';
import { head, moveTable, beforeAfter, figures, proscons, subPane, acctBlock } from './parts.mjs';

const BAR = (a, m) => ['search', 'mag', 'deals', 'bell', ['gear', a, m]];

const secData = () =>
  `<section class="sc" data-sec="data"><h3>${ico('db', 18)} Data source</h3><p>Kept on this device only. Auto reads Firebase and falls back to the desktop copy through Google Drive if Firebase fails.</p>${dataSelect()}${statusDl()}</section>`;
const secCur = () =>
  `<section class="sc" data-sec="cur"><h3>${ico('money', 18)} Display currency</h3><p>Every price is shown in this currency. A shop's own price stays as the shop gives it.</p>${curSelect()}</section>`;
const secDeal = () =>
  `<section class="sc" data-sec="deal"><h3>${ico('pct', 18)} Deal percentage</h3><p>${dealText()}</p>${stepper()}<div class="note ok">The Deals view keeps its own stepper. Both change this one number.</div></section>`;
const secSrc = (phone) =>
  `<section class="sc" data-sec="src"><h3>${ico('bag', 18)} Price sources <span class="tg">7 of 15</span></h3><p>${srcIntro(phone)}</p>${srcCards(phone)}${addReset(phone)}</section>`;
const secAcct = () => `<section class="sc" data-sec="acct"><h3>${ico('user', 18)} Account</h3>${acctBlock()}</section>`;

const jump = () =>
  `<div class="jump">${[['data', 'Data source'], ['cur', 'Currency'], ['deal', 'Deal percentage'], ['src', 'Price sources'], ['acct', 'Account']].map(([k, t]) => `<span data-jump="${k}">${t}</span>`).join('')}</div>`;
const title = () => `<div class="ptitle"><button type="button" class="backl" data-go="main">${ico('left', 14)} Sets</button><h2>Settings</h2></div>`;

const phonePanes =
  mainPane('main', BAR('data-go="set"', 'hl'), true, '', true) +
  subPane('set', `${hdr(BAR('data-go="main"', 'on'), true)}<div class="pg wb">${title()}${jump()}${secData()}${secCur()}${secDeal()}${secSrc(true)}${secAcct()}</div>`, { phone: true });

const pcPanes =
  mainPane('main', BAR('data-go="set"', 'hl'), false, '', true) +
  subPane('set', `${hdr(BAR('data-go="main"', 'on'), false)}<div class="pg" style="max-width:1120px">${title()}<div class="cols2"><div>${secData()}${secCur()}${secDeal()}${secAcct()}</div><div>${secSrc(false)}</div></div></div>`);

export default () =>
  head({
    letter: 'A',
    title: 'Gear, one page',
    lead: 'One gear button takes the place of the currency select, the data select, Sources and Sign out. It opens Settings as a view of its own, the way Magazines and Deals open: one scrolling page with a card for each thing. The Price Sources cards are today\'s modal content, moved as they are.',
    reach: '<p><b>Phone:</b> the gear is the last icon in the top bar; the bottom All / Planned / Purchased bar stays, with no cell lit, and a tap on it goes back to the sets. <b>PC:</b> the same gear with the word Settings, and the page lays out in two columns (the small cards on the left, the price sources on the right).</p>',
  }) +
  moveTable([
    ['Display currency', 'Moves to Settings (Currency card)', 'Moves to Settings', true],
    ['Data source select', 'Moves to Settings (Data source card, with the storage facts the tray\'s Settings... shows today)', 'Moves to Settings', true],
    ['Sources button and its modal', 'Moves: the modal\'s cards become the Price sources card, unchanged', 'Moves, with the Teach panel as today', true],
    ['Deal percentage', 'A second home in Settings; the Deals view keeps its stepper, both change the same value', 'Same', false],
    ['Sign out', 'Moves to the Account card at the foot of Settings', 'Moves to the Account card', true],
    ['Magazines, Deals, bell, search', 'Stay (icons on the phone, words on the PC)', 'Stay'],
    ['Gear (new)', 'Last icon in the bar', 'Last button, labelled Settings'],
    ['Looks palette button', 'Unchanged (round button, bottom right)', 'Unchanged'],
  ]) +
  beforeAfter(BAR('', 'hl'), BAR('', 'hl')) +
  figures({
    phone: phoneFrame('aph', phonePanes),
    pc: pcFrame('apc', pcPanes),
    phoneCap: 'Phone: <em>tap the gear</em>, then the jump chips, the stepper, a currency',
    pcCap: 'PC (Chrome app, desktop layout): <em>click Settings</em>',
  }) +
  proscons({
    pros: [
      'The least new thinking: every control lives on one page, in the order of the header it came from.',
      'The phone bar drops from eight things to six, with no menu to learn.',
      'Settings is a view like Magazines and Deals, so no new kind of screen (no sheet, no drill-in).',
      'The Price sources cards move as they are: the smallest rewrite of that code.',
      'Room to grow: Looks, notifications and the storage facts have a home.',
    ],
    cons: [
      'The phone page is long: the seven source cards alone are several screens, and every card is open. The jump chips help, but it is still a scroll.',
      'A view takes you out of the sets, where a sheet would not.',
      'The deal percentage lives in two places (Settings and the Deals view).',
      'Sign out is two steps away (gear, then the page\'s foot).',
    ],
    notes: [
      'App.tsx: a third value for the existing <code>view</code> state beside \'magazines\' and \'deals\'; a <code>SettingsView</code> component; the gear replaces four header controls (display-currency, data-source, Sources, Sign out).',
      'The Price Sources modal body (App.tsx, the block after the Sources button\'s modal) becomes a shared <code>PriceSourcesEditor</code> that A renders inline; <code>usePriceSources</code>, <code>SourceIdInput</code> and <code>TeachSourcePanel</code> are untouched.',
      'The data-source and currency state already sit in App; pass them down. <code>useDealThreshold</code> is called once and handed to both steppers.',
      'The tray\'s Settings... quick action (<code>/?open=storage</code>) would open this page, and <code>WebStorageDialog</code> folds into the Data source card.',
      'The phone bottom bar uses <code>filter</code> null, as the Deals view does. No Firestore rules change.',
    ],
  });
