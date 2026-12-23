import { describe, expect, it, vi } from 'vitest';
import {
  createQuotaMemory,
  describeResume,
  describeResumeForPage,
  FirestoreQuotaError,
  isFirestoreQuotaError,
  isQuotaAnswer,
  nextQuotaReset,
  QUOTA_RESET_SLACK_MS,
  quotaAwareFetch,
  quotaResumeAt,
  resumeClock,
} from './quotaReset';

const BUDAPEST = 'Europe/Budapest';
const iso = (d: Date) => d.toISOString();

describe('nextQuotaReset: the next midnight in Los Angeles', () => {
  it('is 07:00 UTC in summer (PDT), which is 09:00 in Budapest (CEST)', () => {
    const reset = nextQuotaReset(new Date('2026-07-15T03:00:00Z'));
    expect(iso(reset)).toBe('2026-07-15T07:00:00.000Z');
    expect(resumeClock(reset, reset, 'en-GB', BUDAPEST)).toBe('09:00');
  });

  it('is 08:00 UTC in winter (PST), which is 09:00 in Budapest (CET)', () => {
    const reset = nextQuotaReset(new Date('2026-12-01T03:00:00Z'));
    expect(iso(reset)).toBe('2026-12-01T08:00:00.000Z');
    expect(resumeClock(reset, reset, 'en-GB', BUDAPEST)).toBe('09:00');
  });

  it('is the following midnight once today has passed', () => {
    // 09:30 UTC on 1 December is 01:30 in Los Angeles: the reset at 08:00 UTC has gone by.
    expect(iso(nextQuotaReset(new Date('2026-12-01T09:30:00Z')))).toBe('2026-12-02T08:00:00.000Z');
    // Exactly at the reset it is the next one, never "now".
    expect(iso(nextQuotaReset(new Date('2026-12-01T08:00:00Z')))).toBe('2026-12-02T08:00:00.000Z');
    expect(iso(nextQuotaReset(new Date('2026-12-01T07:59:59Z')))).toBe('2026-12-01T08:00:00.000Z');
  });

  it('follows the clock change in March, when the offset differs before and after the midnight', () => {
    // Los Angeles went to PDT at 10:00 UTC on 8 March 2026, so midnight on the 9th is 07:00 UTC;
    // the day before (the 8th, at 00:00) was still PST: 08:00 UTC.
    expect(iso(nextQuotaReset(new Date('2026-03-08T05:00:00Z')))).toBe('2026-03-08T08:00:00.000Z');
    expect(iso(nextQuotaReset(new Date('2026-03-08T12:00:00Z')))).toBe('2026-03-09T07:00:00.000Z');
    expect(iso(nextQuotaReset(new Date('2026-03-08T20:00:00Z')))).toBe('2026-03-09T07:00:00.000Z');
  });

  it('follows the clock change in November, the 25-hour day', () => {
    // Los Angeles went back to PST at 09:00 UTC on 1 November 2026: midnight on the 2nd is 08:00 UTC,
    // midnight on the 1st was PDT (07:00 UTC).
    expect(iso(nextQuotaReset(new Date('2026-11-01T05:00:00Z')))).toBe('2026-11-01T07:00:00.000Z');
    expect(iso(nextQuotaReset(new Date('2026-11-01T08:00:00Z')))).toBe('2026-11-02T08:00:00.000Z');
    expect(iso(nextQuotaReset(new Date('2026-11-01T20:00:00Z')))).toBe('2026-11-02T08:00:00.000Z');
  });

  it('is 08:00 in Budapest for the few weeks the two zones disagree about summer time', () => {
    // 15 March 2026: Los Angeles is on PDT since the 8th, Budapest is still on CET until the 29th.
    const reset = nextQuotaReset(new Date('2026-03-15T03:00:00Z'));
    expect(iso(reset)).toBe('2026-03-15T07:00:00.000Z');
    expect(resumeClock(reset, reset, 'en-GB', BUDAPEST)).toBe('08:00');
  });

  it('works for any named zone, not only the quota’s', () => {
    expect(iso(nextQuotaReset(new Date('2026-12-01T03:00:00Z'), 'UTC'))).toBe(
      '2026-12-02T00:00:00.000Z'
    );
  });
});

describe('quotaResumeAt', () => {
  it('adds a couple of minutes to the reset', () => {
    const now = new Date('2026-12-01T03:00:00Z');
    expect(quotaResumeAt(now).getTime() - nextQuotaReset(now).getTime()).toBe(QUOTA_RESET_SLACK_MS);
    expect(iso(quotaResumeAt(now))).toBe('2026-12-01T08:02:00.000Z');
  });
});

describe('the words', () => {
  const now = new Date('2026-12-01T03:00:00Z');
  const until = quotaResumeAt(now);

  it('says "Firebase quota used up, resumes about <time>" for the services', () => {
    expect(describeResume(until, now, 'en-GB', BUDAPEST)).toBe(
      'Firebase quota used up, resumes about 09:02'
    );
  });

  it('names the weekday when the time is not today on the reader’s clock', () => {
    // 20:00 UTC on Tuesday 1 December: the reset the next morning is Wednesday in Budapest.
    const evening = new Date('2026-12-01T20:00:00Z');
    expect(describeResume(quotaResumeAt(evening), evening, 'en-GB', BUDAPEST)).toBe(
      'Firebase quota used up, resumes about Wed 09:02'
    );
    // The same morning, the reader is on the same day.
    expect(resumeClock(until, now, 'en-GB', BUDAPEST)).toBe('09:02');
  });

  it('keeps 24-hour time for an en-GB reader, and names the day in the quota’s own zone', () => {
    // 08:02 UTC is 00:02 in Los Angeles itself. The reset there is always the next
    // midnight, so a reader in Los Angeles always sees it on another day than today.
    expect(resumeClock(until, now, 'en-GB', 'America/Los_Angeles')).toBe('Tue 00:02');
  });

  it('tells the page what happens to its changes, and when', () => {
    const text = describeResumeForPage(now, 'en-GB', BUDAPEST);
    expect(text).toContain("Firebase's free daily quota is used up");
    expect(text).toContain('kept on this device');
    expect(text).toContain('about 09:02');
  });
});

describe('isQuotaAnswer', () => {
  it('is the 429 and the RESOURCE_EXHAUSTED that speaks of the quota', () => {
    expect(isQuotaAnswer(429, 'RESOURCE_EXHAUSTED', 'Quota exceeded for quota metric')).toBe(true);
    expect(isQuotaAnswer(429, null, '')).toBe(true);
    expect(isQuotaAnswer(200, 'RESOURCE_EXHAUSTED', 'Quota exceeded.')).toBe(true);
    expect(isQuotaAnswer(429, 'RESOURCE_EXHAUSTED', 'The project exhausted its quota')).toBe(true);
  });

  it('is not another refusal, nor a 429 about something else', () => {
    expect(isQuotaAnswer(403, 'PERMISSION_DENIED', 'Missing permissions')).toBe(false);
    expect(isQuotaAnswer(500, null, 'Quota')).toBe(false);
    expect(isQuotaAnswer(429, 'RESOURCE_EXHAUSTED', 'Too many requests on this document')).toBe(
      false
    );
  });
});

describe('createQuotaMemory', () => {
  function memory(start = '2026-12-01T03:00:00Z') {
    let t = new Date(start);
    const onChange = vi.fn();
    const quota = createQuotaMemory({
      now: () => t,
      onChange,
      locale: 'en-GB',
      timeZone: BUDAPEST,
    });
    return { quota, onChange, at: (s: string) => void (t = new Date(s)) };
  }

  it('is not out until a refusal, and then out until the reset and a little', () => {
    const { quota, onChange } = memory();
    expect(quota.out()).toBeNull();
    expect(() => quota.guard()).not.toThrow();
    const e = quota.markOut();
    expect(e).toBeInstanceOf(FirestoreQuotaError);
    expect(e.message).toBe('Firebase quota used up, resumes about 09:02');
    expect(iso(e.until)).toBe('2026-12-01T08:02:00.000Z');
    expect(quota.out()).toEqual({
      until: new Date('2026-12-01T08:02:00Z'),
      text: 'Firebase quota used up, resumes about 09:02',
    });
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('guards: a call is refused with the sentence while it is out, before it is sent', () => {
    const { quota } = memory();
    quota.markOut();
    let caught: unknown;
    try {
      quota.guard();
    } catch (e) {
      caught = e;
    }
    expect(isFirestoreQuotaError(caught)).toBe(true);
    expect((caught as Error).message).toBe('Firebase quota used up, resumes about 09:02');
  });

  it('says it once: a second refusal for the same reset is not news', () => {
    const { quota, onChange } = memory();
    quota.markOut();
    quota.markOut();
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('lets go by itself once the time has passed, and says so', () => {
    const { quota, onChange, at } = memory();
    quota.markOut();
    at('2026-12-01T08:01:59Z');
    expect(quota.out()).not.toBeNull();
    at('2026-12-01T08:02:00Z');
    expect(quota.out()).toBeNull();
    expect(() => quota.guard()).not.toThrow();
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(onChange).toHaveBeenLastCalledWith(null);
    // Not announced again.
    quota.out();
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('is out again the next day if it is refused again then', () => {
    const { quota, at } = memory();
    quota.markOut();
    at('2026-12-01T08:03:00Z');
    expect(quota.out()).toBeNull();
    const e = quota.markOut();
    expect(iso(e.until)).toBe('2026-12-02T08:02:00.000Z');
  });

  it('is forgotten by clear, once', () => {
    const { quota, onChange } = memory();
    quota.markOut();
    quota.clear();
    quota.clear();
    expect(quota.out()).toBeNull();
    expect(onChange).toHaveBeenCalledTimes(2);
  });
});

describe('isFirestoreQuotaError', () => {
  it('knows the error across module copies by its name', () => {
    const copy = Object.assign(new Error('x'), { name: 'FirestoreQuotaError', until: new Date() });
    expect(isFirestoreQuotaError(copy)).toBe(true);
    expect(isFirestoreQuotaError(new Error('x'))).toBe(false);
    expect(isFirestoreQuotaError('x')).toBe(false);
  });
});

describe('quotaAwareFetch, for the kit that reads Firestore itself', () => {
  const quotaBody = JSON.stringify({
    error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded.' },
  });

  function setup(answer: () => Response) {
    let t = new Date('2026-12-01T03:00:00Z');
    const quota = createQuotaMemory({ now: () => t, locale: 'en-GB', timeZone: BUDAPEST });
    const inner = vi.fn(async () => answer());
    return {
      quota,
      inner,
      aware: quotaAwareFetch(quota, inner as unknown as typeof fetch),
      at: (s: string) => void (t = new Date(s)),
    };
  }

  it('passes an ordinary answer through, whatever its status', async () => {
    const { aware, inner, quota } = setup(() => new Response('{}', { status: 404 }));
    expect((await aware('https://firestore.googleapis.com/v1/x')).status).toBe(404);
    expect(inner).toHaveBeenCalledTimes(1);
    expect(quota.out()).toBeNull();
  });

  it('turns the quota’s 429 into the plain error and remembers it', async () => {
    const { aware, quota } = setup(() => new Response(quotaBody, { status: 429 }));
    await expect(aware('https://firestore.googleapis.com/v1/x')).rejects.toThrow(
      'Firebase quota used up, resumes about 09:02'
    );
    expect(quota.out()).not.toBeNull();
  });

  it('sends nothing while it is out', async () => {
    const { aware, inner } = setup(() => new Response(quotaBody, { status: 429 }));
    await aware('https://firestore.googleapis.com/v1/x').catch(() => {});
    await expect(aware('https://firestore.googleapis.com/v1/y')).rejects.toThrow(/quota used up/);
    expect(inner).toHaveBeenCalledTimes(1);
  });

  it('sends again after the reset', async () => {
    const { aware, inner, at } = setup(() => new Response(quotaBody, { status: 429 }));
    await aware('https://firestore.googleapis.com/v1/x').catch(() => {});
    at('2026-12-01T08:03:00Z');
    await aware('https://firestore.googleapis.com/v1/x').catch(() => {});
    expect(inner).toHaveBeenCalledTimes(2);
  });

  it('leaves a 429 that is not about the quota alone', async () => {
    const body = JSON.stringify({
      error: { status: 'RESOURCE_EXHAUSTED', message: 'Too many requests on this document.' },
    });
    const { aware, quota } = setup(() => new Response(body, { status: 429 }));
    expect((await aware('https://firestore.googleapis.com/v1/x')).status).toBe(429);
    expect(quota.out()).toBeNull();
  });

  it('keeps the answer’s body readable for the caller that does not throw', async () => {
    const { aware } = setup(() => new Response('{"ok":true}', { status: 200 }));
    const res = await aware('https://firestore.googleapis.com/v1/x');
    expect(await res.json()).toEqual({ ok: true });
  });
});
