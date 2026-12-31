// What a card's lookup says about itself (LT.PHONE.LOOKUP-FEEDBACK). The user: "there is just no feedback if the
// lookup failed in general or if the lookup didn't yield any results". A lookup used to end silently: the website
// handed it to a PC, and anything but "done" fell back to the website's own route with no word about why; a lookup
// that found nothing looked like one that worked, and a failed one only set a flag nobody saw.
//
// One pure module, no imports of the page: the words, and the rules that sort an answer into found / nothing /
// failed. SetCard keeps the note on the card until it is dismissed or the next lookup starts.
//
//   - the PC did it and found data          -> ok
//   - the PC did it and found nothing       -> empty
//   - the PC could not be used (no PC seen, not sent, no claim in 90 s, stopped, failed, too slow, lost)
//       and the website's route (or this PC's local browser) was used instead: its result follows the reason
//   - nothing could be done                 -> error, with the reason

import { isPriceQuote } from '../../lib/priceQuote';
import { CLAIM_TIMEOUT_MS, ONLINE_WINDOW_MS } from './desktopWorker';
import type { RelayReport, RequestResult } from './desktopWorker';
import { isPlaceholderName } from './setIdentity';

export type LookupKind = 'details' | 'prices';

/** ok: found data. empty: looked and found nothing. warn: found, but not the way it should (the PC was not used). error: failed. */
export type LookupTone = 'ok' | 'empty' | 'warn' | 'error';

export interface LookupNote {
  kind: LookupKind;
  tone: LookupTone;
  /** The sentence(s) the card shows, plain words, no dash. */
  text: string;
}

/** Who ran the route that was used when the PC was not: this PC's own local browser (the service), or the website's server. */
export type RouteVia = 'local-browser' | 'website';

/** How the route's own run ended. `found` lists what it found (details), or the shops with a price (prices). */
export type RouteResult =
  | { outcome: 'found'; via: RouteVia; found?: string }
  | { outcome: 'nothing'; via: RouteVia }
  | { outcome: 'failed'; via: RouteVia; reason: string };

const minutes = (n: number) => `${n} minute${n === 1 ? '' : 's'}`;

/** "just now", "25 minutes ago", "3 hours ago", "2 days ago". */
export function agoText(ms: number): string {
  const m = Math.floor(Math.max(0, ms) / 60_000);
  if (m < 1) return 'just now';
  if (m < 60) return `${minutes(m)} ago`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h} hour${h === 1 ? '' : 's'} ago`;
  return `${Math.floor(h / 24)} days ago`;
}

const routeName = (via: RouteVia) => (via === 'local-browser' ? 'This PC' : 'The website');

/** What a Firestore code means for the user, where it is one the user can act on. */
function codeHint(code: string): string {
  if (code === 'permission-denied')
    return 'permission-denied: the rules in your Firebase project may be older than firestore.rules';
  if (code === 'unavailable') return 'unavailable: Firestore could not be reached';
  if (code === 'resource-exhausted')
    return 'resource-exhausted: the free Firestore quota is used up';
  return code;
}

/**
 * Why a PC was not used, as a sentence that stands before "the website's lookup was used". `now` is the
 * clock, for "last seen 25 minutes ago".
 */
export function whyNoPc(report: RelayReport, now = Date.now()): string {
  switch (report.reason) {
    case 'no-pc': {
      if (report.error)
        return `Could not check whether your PC is online (${codeHint(report.error)})`;
      const seen = report.lastSeenAt ? Date.parse(report.lastSeenAt) : NaN;
      if (Number.isFinite(seen))
        return `No PC is online (the last one reported ${agoText(now - seen)}; one counts as online for ${minutes(ONLINE_WINDOW_MS / 60_000)})`;
      return 'No PC has been seen online (the local service reports every few minutes)';
    }
    case 'not-sent':
      return `The request could not be sent to your PC${report.error ? ` (${codeHint(report.error)})` : ''}`;
    case 'no-claim':
      return `Your PC did not pick the request up within ${CLAIM_TIMEOUT_MS / 1000} seconds (it may be busy, or asleep)`;
    case 'cancelled':
      return 'Your PC stopped before it could run the request';
    case 'failed':
      return `Your PC tried and failed${report.error ? `: ${report.error.replace(/[.\s]+$/, '')}` : ''}`;
    case 'timeout':
      return 'Your PC started the request but did not finish it in time';
    case 'lost':
      return `The request to your PC could not be followed${report.error ? ` (${codeHint(report.error)})` : ''}`;
    case 'unknown':
      return 'Your PC could not take the request';
    case 'done':
      return '';
  }
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * What the PC says it did, for a request it finished (`done`): found, found nothing, or could not read. A service
 * that wrote no result (older) is taken at its word that it finished, without claiming it found anything.
 */
export function pcResultNote(kind: LookupKind, report: RelayReport, setNumber: string): LookupNote {
  const r: RequestResult | undefined = report.result;
  if (!r)
    return {
      kind,
      tone: 'ok',
      text:
        kind === 'details'
          ? 'Your PC finished the lookup. The card shows what it found.'
          : 'Your PC finished reading the shops. The card shows what it found.',
    };
  if (r.sets === 0)
    return {
      kind,
      tone: 'warn',
      text: `Your PC could not find ${setNumber} in your account (it may have been removed), so nothing was looked up.`,
    };
  if (r.found + r.nothing + r.failed === 0)
    return {
      kind,
      tone: 'empty',
      text: `Your PC finished, but read nothing for ${setNumber}: a purchased set is not priced, and a set removed during the run is skipped.`,
    };
  if (r.found > 0) {
    if (kind === 'details')
      return { kind, tone: 'ok', text: `Your PC looked up ${setNumber} and found its details.` };
    const shops =
      r.quotes !== undefined && r.sources !== undefined
        ? `: ${r.quotes} of ${plural(r.sources, 'shop', 'shops')} ${r.quotes === 1 ? 'has' : 'have'} a price`
        : ' and found prices';
    return { kind, tone: 'ok', text: `Your PC read the shops${shops}.` };
  }
  if (r.failed > 0)
    return {
      kind,
      tone: 'error',
      text:
        kind === 'details'
          ? `Your PC could not read the page for ${setNumber}, so nothing was changed. Try again in a while.`
          : `Your PC could not read the shops for ${setNumber}, so no prices were saved. Try again in a while.`,
    };
  return {
    kind,
    tone: 'empty',
    text:
      kind === 'details'
        ? `Your PC looked up ${setNumber} and found nothing to save: no details or price on LEGO.com or Brickset.`
        : r.sources !== undefined && r.sources > 0
          ? `Your PC read the shops and none of the ${plural(r.sources, 'shop', 'shops')} has a price for ${setNumber}.`
          : `Your PC read the shops and none has a price for ${setNumber}.`,
  };
}

/** What the route's own run says, as a sentence. */
function routeSentence(kind: LookupKind, setNumber: string, route: RouteResult): string {
  const who = routeName(route.via);
  switch (route.outcome) {
    case 'found':
      return kind === 'details'
        ? `${who} looked up ${setNumber} and found ${route.found || 'its details'}.`
        : `${who} read the shops${route.found ? `: ${route.found}` : ' and found prices'}.`;
    case 'nothing':
      return kind === 'details'
        ? `${who} looked up ${setNumber} and found nothing: no details or price on LEGO.com or Brickset.`
        : `${who} read the shops and none has a price for ${setNumber}.`;
    case 'failed':
      return `${who} could not finish the lookup: ${route.reason.replace(/[.\s]+$/, '')}.`;
  }
}

/**
 * The note for a lookup. `relay` is the hand-off to a PC when one was tried (the website and the phone); `route` is
 * the run of the website's route or this PC's local browser when it ran (always, unless the PC did the work).
 */
export function lookupNote(input: {
  kind: LookupKind;
  setNumber: string;
  relay?: RelayReport | null;
  route?: RouteResult | null;
  now?: number;
}): LookupNote {
  const { kind, setNumber, relay, route, now } = input;
  if (relay && relay.reason === 'done') return pcResultNote(kind, relay, setNumber);
  if (!route)
    return {
      kind,
      tone: 'error',
      text: relay ? `${whyNoPc(relay, now)}. Nothing was looked up.` : 'The lookup did not run.',
    };
  const sentence = routeSentence(kind, setNumber, route);
  const text = relay
    ? `${whyNoPc(relay, now)}, so ${sentence.charAt(0).toLowerCase()}${sentence.slice(1)}`
    : sentence;
  // The way the answer came decides the tone: a lookup that worked only by falling back is a warning, not a plain success.
  const tone: LookupTone =
    route.outcome === 'failed'
      ? 'error'
      : route.outcome === 'nothing'
        ? 'empty'
        : relay
          ? 'warn'
          : 'ok';
  return { kind, tone, text };
}

// ---- Sorting the route's answer into found / nothing / failed ------------------------------------------

/** What GET /api/lego/:setNumber answers (the parts the card reads). */
export interface DetailsAnswer {
  name?: string | null;
  image?: string | null;
  priceHuf?: number | null;
  theme?: string | null;
}

/** The parts of a details answer that say something: a real name, a picture, a price, a theme. */
export function detailsFoundParts(
  data: DetailsAnswer | null | undefined,
  setNumber: string
): string[] {
  if (!data) return [];
  const parts: string[] = [];
  if (data.name && !isPlaceholderName(data.name, setNumber)) parts.push('the name');
  if (data.image) parts.push('a picture');
  if (typeof data.priceHuf === 'number' && data.priceHuf > 0) parts.push('the price');
  if (data.theme) parts.push('the theme');
  return parts;
}

/** "the name, a picture and the price". */
export function listParts(parts: string[]): string {
  if (parts.length <= 1) return parts.join('');
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

/** The route's answer for a details lookup that came back with data. */
export function detailsRoute(
  data: DetailsAnswer | null | undefined,
  setNumber: string,
  via: RouteVia
): RouteResult {
  const parts = detailsFoundParts(data, setNumber);
  return parts.length > 0
    ? { outcome: 'found', via, found: listParts(parts) }
    : { outcome: 'nothing', via };
}

/**
 * The route's answer for a lookup whose HTTP answer was not a success. A 404 is "no such set", an answer, not a
 * failure; a 429 is a throttle; any other status carries the server's own words when it sent some.
 */
export function failedRoute(
  status: number | null,
  serverError: string | null | undefined,
  via: RouteVia
): RouteResult {
  if (status === 404) return { outcome: 'nothing', via };
  if (status === null)
    return {
      outcome: 'failed',
      via,
      reason: 'the request did not get through (offline, or the server is not reachable)',
    };
  if (status === 429)
    return { outcome: 'failed', via, reason: 'too many lookups at once, try again in a minute' };
  const words = (serverError ?? '').trim().split('\n')[0].slice(0, 160);
  return {
    outcome: 'failed',
    via,
    reason: words ? `${words} (error ${status})` : `the server answered with error ${status}`,
  };
}

/** The `error` text of a route's JSON error answer, or null when it has none (or is not JSON). */
export async function serverErrorOf(res: Pick<Response, 'json'>): Promise<string | null> {
  try {
    const body = (await res.json()) as { error?: unknown } | null;
    return typeof body?.error === 'string' ? body.error : null;
  } catch {
    return null;
  }
}

/** The route's answer for a price lookup that came back with the market prices map. */
export function pricesRoute(
  data: Record<string, unknown> | null | undefined,
  sourceCount: number,
  via: RouteVia
): RouteResult {
  const quotes = data ? Object.values(data).filter((q) => isPriceQuote(q)).length : 0;
  if (quotes === 0) return { outcome: 'nothing', via };
  return {
    outcome: 'found',
    via,
    found: `${quotes} of ${plural(Math.max(sourceCount, quotes), 'shop', 'shops')} ${quotes === 1 ? 'has' : 'have'} a price`,
  };
}
