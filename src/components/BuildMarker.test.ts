import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { BUILD, BUILD_LABEL, fetchServerBuild } from '../lib/build';
import { BuildMarker, LiveBuildMarker } from './BuildMarker';

const label = 'Build 9d2c91f, 23 Dec 2026 11:01 UTC';

describe('BuildMarker', () => {
  it('shows the build it was made from', () => {
    const html = renderToStaticMarkup(
      createElement(BuildMarker, { label, commit: '9d2c91f', serverCommit: null })
    );
    expect(html).toContain(label);
    expect(html).toContain('data-testid="build-marker"');
    expect(html).not.toContain('reload');
  });

  it('says so when the server is on another commit (an older copy still served from the cache)', () => {
    const html = renderToStaticMarkup(
      createElement(BuildMarker, { label, commit: '9d2c91f', serverCommit: 'c30e9df03e5b' })
    );
    expect(html).toContain('the server has c30e9df');
    expect(html).toContain('reload to update this copy');
  });

  it('says nothing about the server when it is the same commit', () => {
    const html = renderToStaticMarkup(
      createElement(BuildMarker, {
        label,
        commit: '9d2c91f03e5b8a4c',
        serverCommit: '9d2c91f',
      })
    );
    expect(html).not.toContain('the server has');
  });

  it('renders on the first pass before the server has answered (the live one reads it after)', () => {
    const html = renderToStaticMarkup(createElement(LiveBuildMarker));
    expect(html).toContain(BUILD_LABEL);
  });

  it('is a dev build in the tests, with no time', () => {
    expect(BUILD).toEqual({ commit: 'dev', builtAt: null });
    expect(BUILD_LABEL).toBe('Build dev');
  });
});

describe('fetchServerBuild', () => {
  const answer = (init: { ok?: boolean; body?: unknown; reject?: boolean }) =>
    vi.fn(async () => {
      if (init.reject) throw new Error('offline');
      return { ok: init.ok ?? true, json: async () => init.body } as unknown as Response;
    }) as unknown as typeof fetch;

  it("reads the server's commit without the cache", async () => {
    const f = answer({ body: { commit: 'c30e9df03e5b' } });
    expect(await fetchServerBuild(f)).toEqual({ commit: 'c30e9df03e5b' });
    expect(f).toHaveBeenCalledWith('/api/version', { cache: 'no-store' });
  });

  it('reads a server that knows no commit as null', async () => {
    expect(await fetchServerBuild(answer({ body: { commit: null } }))).toEqual({ commit: null });
  });

  it('gives null when the server does not answer, refuses or says nothing readable', async () => {
    expect(await fetchServerBuild(answer({ reject: true }))).toBeNull();
    expect(await fetchServerBuild(answer({ ok: false, body: {} }))).toBeNull();
  });
});
