# LT.SCANNER: the Scanner is PWA-only, by the user's choice

**Decision (1 Jan 2027).** The user: "so we can build a scanner that checks the codes on the boxes and shows which
minifig is in the box / it should only be available in the pwa of lego tracker, as a new menu in the bottom bar called
Scanner".

The usual rule is that the Chrome app (the website installed from Chrome on a PC) acts exactly like the retired
desktop app, and a difference between them raises a parity item. The Scanner breaks that rule on purpose, at the
user's explicit request: it is a phone's tool (a camera held over a box in a shop), so it exists only in the PWA on a
phone or a tablet. **No parity item is raised for it**, and a parity check that finds the Scanner missing on a PC
should not report it.

## Where it shows and where it does not

| Place | Scanner |
| --- | --- |
| Phone or tablet (the installed PWA, or the website in the phone's browser), below 768 px | the fifth cell of the bottom bar, after Magazines; `/scanner` opens it |
| PC: the Chrome app or the website, any window size | none: no bottom bar cell, no header button, and `/scanner` shows the sets list |
| PC layout (768 px and up) on any device | none: the bottom bar is hidden there and the toolbar's switch never has a Scanner |

"Phone or tablet" is `isPhoneDevice` (`src/lib/device.ts`): by the device, never the window's width, so a PC's
Chrome app in a narrow window has no Scanner either. The gate is `shownView` (`src/lib/viewRoute.ts`) and the
`scanner` prop App gives `StatusFilterBottomBar` only when `onPhone` is true. `src/scannerWiring.test.ts` and
`src/components/StatusFilterBar.test.ts` hold it; `scripts/scanner-check.cjs` shows both layouts in Edge.
