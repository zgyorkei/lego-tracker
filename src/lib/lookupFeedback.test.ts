import { describe, expect, it } from 'vitest';
import { CLAIM_TIMEOUT_MS, ONLINE_WINDOW_MS } from './desktopWorker';
import type { RelayReport, RelayReason } from './desktopWorker';
import {
  agoText,
  detailsFoundParts,
  detailsRoute,
  failedRoute,
  listParts,
  lookupNote,
  pcResultNote,
  pricesRoute,
  serverErrorOf,
  whyNoPc,
  type LookupNote,
} from './lookupFeedback';

const NOW = Date.parse('2026-12-31T12:00:00.000Z');
// The en dash and the em dash, by code point so that this file holds neither.
const NO_DASH = new RegExp(`[${String.fromCharCode(0x2013)}${String.fromCharCode(0x2014)}]`);

const report = (reason: RelayReason, over: Partial<RelayReport> = {}): RelayReport => ({
  outcome:
    reason === 'done'
      ? 'done'
      : reason === 'failed' || reason === 'timeout'
        ? 'failed'
        : 'unavailable',
  reason,
  ...over,
});

describe('agoText', () => {
  it('says how long ago in whole units', () => {
    expect(agoText(0)).toBe('just now');
    expect(agoText(59_000)).toBe('just now');
    expect(agoText(60_000)).toBe('1 minute ago');
    expect(agoText(25 * 60_000)).toBe('25 minutes ago');
    expect(agoText(3 * 3_600_000)).toBe('3 hours ago');
    expect(agoText(49 * 3_600_000)).toBe('2 days ago');
    expect(agoText(-5)).toBe('just now');
  });
});

describe('whyNoPc: every way a PC is not used', () => {
  it('no PC seen: when it last reported, or that none has', () => {
    const last = new Date(NOW - 25 * 60_000).toISOString();
    expect(whyNoPc(report('no-pc', { lastSeenAt: last }), NOW)).toBe(
      `No PC is online (the last one reported 25 minutes ago; one counts as online for ${ONLINE_WINDOW_MS / 60_000} minutes)`
    );
    expect(whyNoPc(report('no-pc', { lastSeenAt: null }), NOW)).toContain(
      'No PC has been seen online'
    );
    expect(whyNoPc(report('no-pc'), NOW)).toContain('No PC has been seen online');
  });

  it('no PC seen because the check itself failed: names the Firestore problem', () => {
    const text = whyNoPc(report('no-pc', { error: 'permission-denied' }), NOW);
    expect(text).toContain('Could not check whether your PC is online');
    expect(text).toContain('permission-denied');
    expect(text).toContain('firestore.rules');
  });

  it('not sent, no claim, cancelled, failed, timeout, lost, unknown', () => {
    expect(whyNoPc(report('not-sent', { error: 'unavailable' }), NOW)).toBe(
      'The request could not be sent to your PC (unavailable: Firestore could not be reached)'
    );
    expect(whyNoPc(report('not-sent'), NOW)).toBe('The request could not be sent to your PC');
    expect(whyNoPc(report('no-claim'), NOW)).toContain(`within ${CLAIM_TIMEOUT_MS / 1000} seconds`);
    expect(whyNoPc(report('cancelled'), NOW)).toBe(
      'Your PC stopped before it could run the request'
    );
    expect(whyNoPc(report('failed', { error: 'The desktop browser did not start.' }), NOW)).toBe(
      'Your PC tried and failed: The desktop browser did not start'
    );
    expect(whyNoPc(report('failed'), NOW)).toBe('Your PC tried and failed');
    expect(whyNoPc(report('timeout'), NOW)).toContain('did not finish it in time');
    expect(whyNoPc(report('lost', { error: 'resource-exhausted' }), NOW)).toContain(
      'free Firestore quota is used up'
    );
    expect(whyNoPc(report('unknown'), NOW)).toBe('Your PC could not take the request');
    expect(whyNoPc(report('done'), NOW)).toBe('');
  });

  it('never writes a dash', () => {
    const reasons: RelayReason[] = [
      'no-pc',
      'not-sent',
      'no-claim',
      'cancelled',
      'failed',
      'timeout',
      'lost',
      'unknown',
    ];
    for (const reason of reasons)
      expect(
        whyNoPc(
          report(reason, { error: 'permission-denied', lastSeenAt: new Date(NOW).toISOString() }),
          NOW
        )
      ).not.toMatch(NO_DASH);
  });
});

describe('pcResultNote: what the PC says it did', () => {
  const done = (result?: RelayReport['result']) => report('done', result ? { result } : {});

  it('a service that wrote no result is taken at its word, without claiming a find', () => {
    const n = pcResultNote('details', done(), '75192-1');
    expect(n.tone).toBe('ok');
    expect(n.text).toBe('Your PC finished the lookup. The card shows what it found.');
    expect(pcResultNote('prices', done(), '75192-1').text).toContain('reading the shops');
  });

  it('found data', () => {
    const d = pcResultNote(
      'details',
      done({ sets: 1, found: 1, nothing: 0, failed: 0 }),
      '75192-1'
    );
    expect(d).toMatchObject({ tone: 'ok', kind: 'details' });
    expect(d.text).toBe('Your PC looked up 75192-1 and found its details.');
    const p = pcResultNote(
      'prices',
      done({ sets: 1, found: 1, nothing: 0, failed: 0, quotes: 3, sources: 5 }),
      '75192-1'
    );
    expect(p.tone).toBe('ok');
    expect(p.text).toBe('Your PC read the shops: 3 of 5 shops have a price.');
    expect(
      pcResultNote(
        'prices',
        done({ sets: 1, found: 1, nothing: 0, failed: 0, quotes: 1, sources: 1 }),
        'x'
      ).text
    ).toBe('Your PC read the shops: 1 of 1 shop has a price.');
    expect(
      pcResultNote('prices', done({ sets: 1, found: 1, nothing: 0, failed: 0 }), 'x').text
    ).toBe('Your PC read the shops and found prices.');
  });

  it('found nothing: a plain "nothing", never a success', () => {
    const d = pcResultNote(
      'details',
      done({ sets: 1, found: 0, nothing: 1, failed: 0 }),
      '75192-1'
    );
    expect(d.tone).toBe('empty');
    expect(d.text).toContain('found nothing to save');
    const p = pcResultNote(
      'prices',
      done({ sets: 1, found: 0, nothing: 1, failed: 0, quotes: 0, sources: 4 }),
      '75192-1'
    );
    expect(p.tone).toBe('empty');
    expect(p.text).toBe('Your PC read the shops and none of the 4 shops has a price for 75192-1.');
    expect(
      pcResultNote('prices', done({ sets: 1, found: 0, nothing: 1, failed: 0 }), 'x').text
    ).toBe('Your PC read the shops and none has a price for x.');
  });

  it('could not read: an error, with advice', () => {
    const d = pcResultNote(
      'details',
      done({ sets: 1, found: 0, nothing: 0, failed: 1 }),
      '75192-1'
    );
    expect(d.tone).toBe('error');
    expect(d.text).toContain('could not read the page');
    const p = pcResultNote('prices', done({ sets: 1, found: 0, nothing: 0, failed: 1 }), '75192-1');
    expect(p.tone).toBe('error');
    expect(p.text).toContain('no prices were saved');
  });

  it('the set is not in the account, or nothing was covered', () => {
    const gone = pcResultNote(
      'details',
      done({ sets: 0, found: 0, nothing: 0, failed: 0 }),
      '75192-1'
    );
    expect(gone.tone).toBe('warn');
    expect(gone.text).toContain('could not find 75192-1 in your account');
    const none = pcResultNote(
      'prices',
      done({ sets: 1, found: 0, nothing: 0, failed: 0 }),
      '75192-1'
    );
    expect(none.tone).toBe('empty');
    expect(none.text).toContain('read nothing for 75192-1');
  });

  it('never writes a dash', () => {
    const results = [
      undefined,
      { sets: 1, found: 1, nothing: 0, failed: 0, quotes: 2, sources: 3 },
      { sets: 1, found: 0, nothing: 1, failed: 0 },
      { sets: 1, found: 0, nothing: 0, failed: 1 },
      { sets: 0, found: 0, nothing: 0, failed: 0 },
      { sets: 1, found: 0, nothing: 0, failed: 0 },
    ];
    for (const r of results)
      for (const kind of ['details', 'prices'] as const)
        expect(pcResultNote(kind, done(r), '75192-1').text).not.toMatch(NO_DASH);
  });
});

describe('lookupNote: the four outcomes the user asked to tell apart', () => {
  const set = '75192-1';

  it('the PC did it and found data', () => {
    const n = lookupNote({
      kind: 'details',
      setNumber: set,
      relay: report('done', { result: { sets: 1, found: 1, nothing: 0, failed: 0 } }),
    });
    expect(n).toMatchObject({ tone: 'ok', kind: 'details' });
    expect(n.text).toContain('Your PC looked up 75192-1');
  });

  it('the PC did it and found nothing', () => {
    const n = lookupNote({
      kind: 'prices',
      setNumber: set,
      relay: report('done', {
        result: { sets: 1, found: 0, nothing: 1, failed: 0, quotes: 0, sources: 3 },
      }),
    });
    expect(n.tone).toBe('empty');
    expect(n.text).toContain('none of the 3 shops has a price');
  });

  it('no PC was used, so the website route was: its answer follows the reason (a warning when it found data)', () => {
    const n = lookupNote({
      kind: 'details',
      setNumber: set,
      relay: report('no-claim'),
      route: { outcome: 'found', via: 'website', found: 'the name and a picture' },
      now: NOW,
    });
    expect(n.tone).toBe('warn');
    expect(n.text).toBe(
      `Your PC did not pick the request up within ${CLAIM_TIMEOUT_MS / 1000} seconds (it may be busy, or asleep), so the website looked up 75192-1 and found the name and a picture.`
    );
  });

  it('the fallback found nothing: empty, still naming why the PC was not used', () => {
    const n = lookupNote({
      kind: 'prices',
      setNumber: set,
      relay: report('no-pc', { lastSeenAt: null }),
      route: { outcome: 'nothing', via: 'website' },
      now: NOW,
    });
    expect(n.tone).toBe('empty');
    expect(n.text).toContain('No PC has been seen online');
    expect(n.text).toContain('so the website read the shops and none has a price for 75192-1.');
  });

  it('the lookup failed, with the reason', () => {
    const n = lookupNote({
      kind: 'details',
      setNumber: set,
      relay: report('failed', { error: 'The desktop browser did not start' }),
      route: failedRoute(502, 'Brickset is down', 'website'),
      now: NOW,
    });
    expect(n.tone).toBe('error');
    expect(n.text).toContain('Your PC tried and failed: The desktop browser did not start');
    expect(n.text).toContain(
      'the website could not finish the lookup: Brickset is down (error 502).'
    );
  });

  it('a lookup with no PC tried (this PC reads it, or Demo Mode): its own word, no warning for a plain success', () => {
    const ok = lookupNote({
      kind: 'details',
      setNumber: set,
      route: { outcome: 'found', via: 'local-browser', found: 'the name' },
    });
    expect(ok).toMatchObject({ tone: 'ok', text: 'This PC looked up 75192-1 and found the name.' });
    const bad = lookupNote({
      kind: 'details',
      setNumber: set,
      route: failedRoute(null, null, 'local-browser'),
    });
    expect(bad.tone).toBe('error');
    expect(bad.text).toContain('This PC could not finish the lookup');
  });

  it('no route ran after a PC that was not used: says nothing was looked up', () => {
    const n = lookupNote({ kind: 'details', setNumber: set, relay: report('lost'), now: NOW });
    expect(n.tone).toBe('error');
    expect(n.text.endsWith('Nothing was looked up.')).toBe(true);
    expect(lookupNote({ kind: 'details', setNumber: set }).text).toBe('The lookup did not run.');
  });

  it('never writes a dash', () => {
    const notes: LookupNote[] = [
      lookupNote({
        kind: 'details',
        setNumber: set,
        relay: report('no-pc', { lastSeenAt: new Date(NOW - 7_200_000).toISOString() }),
        route: failedRoute(429, null, 'website'),
        now: NOW,
      }),
      lookupNote({
        kind: 'prices',
        setNumber: set,
        relay: report('failed', { error: 'x. ' }),
        route: failedRoute(null, null, 'local-browser'),
        now: NOW,
      }),
      lookupNote({ kind: 'details', setNumber: set, relay: report('timeout'), now: NOW }),
    ];
    for (const n of notes) expect(n.text).not.toMatch(NO_DASH);
  });
});

describe('sorting a route answer into found / nothing / failed', () => {
  it('details: the parts that say something, a placeholder name does not count', () => {
    expect(
      detailsFoundParts(
        { name: 'Millennium Falcon', image: 'x', priceHuf: 1, theme: 'Star Wars' },
        '75192-1'
      )
    ).toEqual(['the name', 'a picture', 'the price', 'the theme']);
    expect(
      detailsFoundParts({ name: '75192-1', priceHuf: 0, image: null, theme: '' }, '75192-1')
    ).toEqual([]);
    expect(detailsFoundParts({ name: 'LEGO Set 75192-1' }, '75192-1')).toEqual([]);
    expect(detailsFoundParts(null, '75192-1')).toEqual([]);
  });

  it('listParts reads as a sentence', () => {
    expect(listParts([])).toBe('');
    expect(listParts(['the name'])).toBe('the name');
    expect(listParts(['the name', 'a picture'])).toBe('the name and a picture');
    expect(listParts(['the name', 'a picture', 'the price'])).toBe(
      'the name, a picture and the price'
    );
  });

  it('detailsRoute: found when anything came back, nothing when it did not', () => {
    expect(detailsRoute({ name: 'Castle', priceHuf: 5 }, '1-1', 'website')).toEqual({
      outcome: 'found',
      via: 'website',
      found: 'the name and the price',
    });
    expect(detailsRoute({ name: '1-1', priceHuf: 0 }, '1-1', 'local-browser')).toEqual({
      outcome: 'nothing',
      via: 'local-browser',
    });
  });

  it('failedRoute: 404 is an answer, not a failure; the rest say what went wrong', () => {
    expect(failedRoute(404, 'No such set', 'website')).toEqual({
      outcome: 'nothing',
      via: 'website',
    });
    expect(failedRoute(429, null, 'website')).toMatchObject({
      outcome: 'failed',
      reason: 'too many lookups at once, try again in a minute',
    });
    expect(failedRoute(null, null, 'website')).toMatchObject({
      outcome: 'failed',
      reason: 'the request did not get through (offline, or the server is not reachable)',
    });
    expect(failedRoute(502, 'Brickset is down\nstack', 'website')).toMatchObject({
      reason: 'Brickset is down (error 502)',
    });
    expect(failedRoute(500, '  ', 'website')).toMatchObject({
      reason: 'the server answered with error 500',
    });
    expect(failedRoute(500, 'x'.repeat(400), 'website')).toMatchObject({
      reason: `${'x'.repeat(160)} (error 500)`,
    });
  });

  it("serverErrorOf: the answer's error text, or null", async () => {
    expect(await serverErrorOf({ json: async () => ({ error: 'boom' }) })).toBe('boom');
    expect(await serverErrorOf({ json: async () => ({ error: 5 }) })).toBeNull();
    expect(await serverErrorOf({ json: async () => null })).toBeNull();
    expect(
      await serverErrorOf({
        json: async () => {
          throw new Error('not json');
        },
      })
    ).toBeNull();
  });

  it('pricesRoute: counts the shops with a price, not the metadata keys', () => {
    const quote = { price: 10, priceHuf: 4000 };
    expect(
      pricesRoute({ exchangeRate: 400, a: quote, b: quote, error: false }, 5, 'website')
    ).toEqual({
      outcome: 'found',
      via: 'website',
      found: '2 of 5 shops have a price',
    });
    expect(pricesRoute({ a: quote }, 1, 'local-browser')).toMatchObject({
      found: '1 of 1 shop has a price',
    });
    expect(pricesRoute({ exchangeRate: 400 }, 5, 'website')).toEqual({
      outcome: 'nothing',
      via: 'website',
    });
    expect(pricesRoute(null, 5, 'website')).toEqual({ outcome: 'nothing', via: 'website' });
  });
});
