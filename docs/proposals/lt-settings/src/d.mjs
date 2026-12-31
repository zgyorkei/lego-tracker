// Choice D: "Settings sheet". The gear opens a sheet over the sets (a full-height bottom sheet on the phone,
// a drawer on the PC) with accordion sections that show their current value; closing it returns to the same
// place in the list. No new view: it reuses the app's Modal.
import { ico, mainPane, phoneFrame, pcFrame, dataCards, curChips, stepper, dealText, srcIntro, srcAcc, addReset, statusDl } from './kit.mjs';
import { head, moveTable, beforeAfter, figures, proscons } from './parts.mjs';

const BAR = (a, m) => ['search', 'mag', 'deals', 'bell', ['gear', a, m]];

const sec = (icon, name, sum, inner, open = false) =>
  `<details class="acc big" name="sec"${open ? ' open' : ''}><summary>${ico(icon, 20)}<span style="flex:1">${name}<small>${sum}</small></span>${ico('down', 16).replace('class="i"', 'class="i ch"')}</summary><div class="ab2">${inner}</div></details>`;

const sheetBody = (phone) =>
  `<div class="sheetx"><h4>Settings</h4><button type="button" class="xb" data-hide="sheet" aria-label="Close">${ico('x', 22)}</button></div>` +
  sec('db', 'Data source', '<span data-echo="data">Auto</span>', `<p class="lead">Where your sets come from on this device.</p>${dataCards()}`, true) +
  sec('money', 'Display currency', '<span data-echo="cur">HUF</span>', `<p class="lead">Every price shows in this currency.</p>${curChips()}`) +
  sec('pct', 'Deal percentage', '<span data-echo="deal">20</span>% below lego.com', `<p class="lead">${dealText()}</p>${stepper()}`) +
  sec('bag', 'Price sources', '7 of 15', `<p class="lead">${srcIntro(phone)}</p>${srcAcc(phone, false).replace(/<details class="acc"/g, '<details name="srcs" class="acc"')}${addReset(phone)}`) +
  sec('info', 'About this copy', 'Firebase, online', statusDl()) +
  `<div class="donebar" style="${phone ? '' : 'bottom:-18px;margin:12px -18px -18px'}"><button type="button" class="btn red">${ico('out', 15)} Sign out</button><button type="button" class="btn go" data-hide="sheet">Done</button></div>`;

const overlay = (phone) =>
  `<div class="ov" data-ov="sheet"><div class="scrim"${phone ? '' : ' style="background:rgba(0,0,0,.16)"'} data-hide="sheet"></div>${phone ? `<div class="sheet full">${sheetBody(true)}</div>` : `<div class="drawer">${sheetBody(false)}</div>`}</div>`;

const phonePanes = mainPane('main', BAR('data-show="sheet"', 'hl'), true, '', true) + overlay(true);
const pcPanes = mainPane('main', BAR('data-show="sheet"', 'hl'), false, '', true) + overlay(false);

export default () =>
  head({
    letter: 'D',
    title: 'Settings sheet',
    lead: 'No new page at all. The gear opens a sheet over the sets: on the phone a full-height bottom sheet, on the PC a drawer from the right. Inside are accordion sections that each show their current value even when closed (Data: Auto, Currency: HUF, Deal percentage 20%, Price sources 7 of 15), and the price sources open one at a time. Closing it, with the cross, Done or a tap outside, puts you back exactly where you were in the list. Sign out sits in the sheet\'s foot.',
    reach: '<p><b>Phone:</b> the gear at the right of the bar opens the sheet; Done is always in view at the foot. <b>PC:</b> the same gear (labelled Settings) opens a 480 px drawer, so the sets stay visible beside it. The top bar is the same as in A: the difference is what the gear opens.</p>',
  }) +
  moveTable([
    ['Display currency', 'Moves into the sheet (Currency section, its value shown while closed)', 'Same', true],
    ['Data source select', 'Moves into the sheet (Data source section)', 'Same', true],
    ['Sources button and modal', 'Moves: Price sources section, one source open at a time', 'Same, with the Teach panel as today', true],
    ['Deal percentage', 'A section in the sheet; the Deals view keeps its stepper', 'Same', false],
    ['Sign out', 'Moves to the sheet\'s foot, next to Done', 'Same', true],
    ['Magazines, Deals, bell, search', 'Stay (icons)', 'Stay'],
    ['Gear (new)', 'Last icon in the bar', 'Last button, labelled Settings'],
    ['Looks palette button', 'Unchanged', 'Unchanged'],
  ]) +
  beforeAfter(BAR('', 'hl'), BAR('', 'hl')) +
  figures({
    phone: phoneFrame('dph', phonePanes),
    pc: pcFrame('dpc', pcPanes),
    phoneCap: 'Phone: <em>tap the gear</em>, open a section, open a source, Done',
    pcCap: 'PC (Chrome app, desktop layout): <em>click Settings</em>',
  }) +
  proscons({
    pros: [
      'The least disruptive: no view change, so the list, the filter and your scroll position stay put.',
      'Values show even when a section is closed, so most visits need no opening.',
      'Done is always in reach on the phone, and the PC drawer keeps the sets in sight.',
      'The smallest wiring: one component, no view state, no route.',
    ],
    cons: [
      'A sheet is a modal layer: a deep link (the tray\'s Settings...) needs it to open itself on load.',
      'A lot in a sheet: seven sources inside an accordion inside a sheet is a tight place to type URLs on a phone.',
      'No room for a big Settings in future (Looks, notifications) without growing the sheet.',
      'The page behind cannot be used while it is open on the phone.',
    ],
    notes: [
      'A <code>SettingsSheet</code> built on the existing <code>Modal</code> (it already portals, traps focus, restores focus and handles Escape); the PC drawer is a CSS variant of it. <code>view</code> state is not touched.',
      'Each section is a <code>details</code> element in an exclusive group (<code>name</code> attribute), so no accordion code; the summaries read the same state as the controls.',
      'The Price Sources modal body is reused with each source as a collapsed row; <code>usePriceSources</code> is unchanged.',
      'The tray\'s <code>/?open=storage</code> opens the sheet with About this copy open; <code>WebStorageDialog</code> folds into that section.',
    ],
  });
