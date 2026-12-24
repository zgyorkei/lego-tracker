import { afterEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { buildLabel, buildTime, commitFromEnv, compareBuilds, shortCommit } from './buildInfo.js';
import { registerApiRoutes } from './server-api.js';

const FULL = '9d2c91f03e5b8a4c1d7f6a2b9e0c3d4f5a6b7c8d';

describe('buildInfo', () => {
  it('shows a hash as its first 7 digits and leaves dev and unknown alone', () => {
    expect(shortCommit(FULL)).toBe('9d2c91f');
    expect(shortCommit('9D2C91F')).toBe('9d2c91f');
    expect(shortCommit('dev')).toBe('dev');
    expect(shortCommit('unknown')).toBe('unknown');
  });

  it("takes the host's commit: Vercel's first, then GitHub Actions', and only a real hash", () => {
    expect(commitFromEnv({ VERCEL_GIT_COMMIT_SHA: FULL, GITHUB_SHA: 'a'.repeat(40) })).toBe(FULL);
    expect(commitFromEnv({ GITHUB_SHA: 'ABCDEF1234567' })).toBe('abcdef1234567');
    expect(commitFromEnv({ VERCEL_GIT_COMMIT_SHA: '  ', GITHUB_SHA: 'a'.repeat(40) })).toBe(
      'a'.repeat(40)
    );
    expect(commitFromEnv({ VERCEL_GIT_COMMIT_SHA: 'not a hash' })).toBeNull();
    expect(commitFromEnv({})).toBeNull();
  });

  it('writes the build time in UTC and nothing for a time that is not one', () => {
    expect(buildTime('2026-12-23T11:01:55.000Z')).toBe('23 Dec 2026 11:01 UTC');
    expect(buildTime('2026-01-05T04:09:00Z')).toBe('5 Jan 2026 04:09 UTC');
    expect(buildTime(null)).toBe('');
    expect(buildTime('yesterday')).toBe('');
  });

  it('labels a build with its commit and time', () => {
    expect(buildLabel({ commit: FULL, builtAt: '2026-12-23T11:01:55.000Z' })).toBe(
      'Build 9d2c91f, 23 Dec 2026 11:01 UTC'
    );
    expect(buildLabel({ commit: 'dev', builtAt: null })).toBe('Build dev');
  });

  it('says the page and the server differ only when both are real and not the same commit', () => {
    expect(compareBuilds(FULL, '9d2c91f')).toBe('same');
    expect(compareBuilds('9d2c91f', FULL.toUpperCase())).toBe('same');
    expect(compareBuilds('9d2c91f', 'c30e9df03e5b')).toBe('differs');
    expect(compareBuilds('dev', '9d2c91f')).toBe('unknown');
    expect(compareBuilds('9d2c91f', null)).toBe('unknown');
    expect(compareBuilds('unknown', 'unknown')).toBe('unknown');
  });
});

describe('GET /api/version', () => {
  afterEach(() => vi.unstubAllEnvs());

  async function get(): Promise<{ status: number; cache: string | null; body: unknown }> {
    const app = express();
    registerApiRoutes(app, { rateLimit: false });
    const server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    try {
      const res = await fetch(
        `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/version`
      );
      return {
        status: res.status,
        cache: res.headers.get('cache-control'),
        body: await res.json(),
      };
    } finally {
      server.close();
    }
  }

  it('answers the commit the deployment was built from, never cached', async () => {
    vi.stubEnv('VERCEL_GIT_COMMIT_SHA', FULL);
    expect(await get()).toEqual({ status: 200, cache: 'no-store', body: { commit: FULL } });
  });

  it('answers null when the host names no commit (a local server)', async () => {
    vi.stubEnv('VERCEL_GIT_COMMIT_SHA', '');
    vi.stubEnv('GITHUB_SHA', '');
    expect((await get()).body).toEqual({ commit: null });
  });
});
