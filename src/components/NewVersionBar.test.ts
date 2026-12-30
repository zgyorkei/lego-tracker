import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { NewVersionBar, NewVersionBarView } from './NewVersionBar';

describe('the new version bar', () => {
  it('names the server build and offers Reload', () => {
    const html = renderToStaticMarkup(
      createElement(NewVersionBarView, { serverCommit: '7A6D5112C0FFEE', onReload: () => {} })
    );
    expect(html).toContain('data-testid="new-version-bar"');
    expect(html).toContain('role="status"');
    expect(html).toContain('A newer version is ready (7a6d511). Reload to use it.');
    expect(html).toContain('>Reload</button>');
  });

  it('writes no dash', () => {
    const html = renderToStaticMarkup(
      createElement(NewVersionBarView, { serverCommit: '7a6d511', onReload: () => {} })
    );
    expect(html).not.toMatch(/[\u2013\u2014]/);
  });

  it('shows nothing until the server has said it runs a newer build (a dev build never does)', () => {
    expect(renderToStaticMarkup(createElement(NewVersionBar))).toBe('');
  });
});
