import { describe, expect, it } from 'vitest';
import { STALE_CHECK_GAP_MS, isStaleBuild, staleCheckDue } from './staleBuild';

describe('when the server is asked which build it runs', () => {
  const NOW = Date.parse('2026-12-30T10:00:00Z');

  it('asks the first time, and not again within five minutes', () => {
    expect(staleCheckDue(null, NOW)).toBe(true);
    expect(staleCheckDue(NOW - STALE_CHECK_GAP_MS + 1, NOW)).toBe(false);
    expect(staleCheckDue(NOW - STALE_CHECK_GAP_MS, NOW)).toBe(true);
    expect(staleCheckDue(NOW - 1000, NOW)).toBe(false);
  });

  it('asks again when the clock was set back, rather than waiting for ever', () => {
    expect(staleCheckDue(NOW + 60_000, NOW)).toBe(true);
  });

  it('takes the gap as a parameter', () => {
    expect(staleCheckDue(NOW - 10, NOW, 5)).toBe(true);
    expect(staleCheckDue(NOW - 10, NOW, 50)).toBe(false);
  });
});

describe('whether this page is an older build than the server', () => {
  it('is stale when both are real commits and differ, whatever the length written', () => {
    expect(isStaleBuild('460443d', '7a6d5112c0ffee')).toBe(true);
    expect(isStaleBuild('460443d1234567890', '7A6D511')).toBe(true);
  });

  it('is not stale for the same commit', () => {
    expect(isStaleBuild('7a6d511', '7a6d5112c0ffee')).toBe(false);
  });

  it('is never stale on a guess: a dev build, no server commit, an odd value', () => {
    expect(isStaleBuild('dev', '7a6d511')).toBe(false);
    expect(isStaleBuild('7a6d511', null)).toBe(false);
    expect(isStaleBuild('7a6d511', 'unknown')).toBe(false);
    expect(isStaleBuild('dev', null)).toBe(false);
  });
});
