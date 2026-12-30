import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { IDLE_BACKFILL, type BackfillStatus } from '../lib/themeBackfill';
import { ThemeBackfillLineView } from './ThemeBackfillLine';

const render = (over: Partial<BackfillStatus>) =>
  renderToStaticMarkup(
    createElement(ThemeBackfillLineView, {
      status: { ...IDLE_BACKFILL, ...over },
      onStart: () => {},
    })
  );

describe('the theme fill line', () => {
  it('shows nothing when no set waits for a theme and nothing went wrong', () => {
    expect(render({})).toBe('');
  });

  it('shows the progress while it reads, with no button under way', () => {
    const html = render({ phase: 'reading', due: 38, total: 41 });
    expect(html).toContain('data-testid="theme-backfill-line"');
    expect(html).toContain('Reading themes: 3 of 41');
    expect(html).toContain('data-tone="info"');
    expect(html).not.toContain('Read themes now');
  });

  it('offers "Read themes now" between batches and when idle with sets waiting', () => {
    expect(render({ phase: 'waiting', due: 30, total: 41 })).toContain('Read themes now');
    const idle = render({ phase: 'idle', due: 2 });
    expect(idle).toContain('2 sets have no theme yet.');
    expect(idle).toContain('Read themes now');
  });

  it('says why it stopped, as a warning with the button', () => {
    const html = render({ phase: 'stopped', due: 12, total: 12, problem: 'refused' });
    expect(html).toContain('data-tone="problem"');
    expect(html).toContain('firestore.rules');
    expect(html).toContain('Read themes now');
  });

  it('writes no dash', () => {
    for (const problem of ['throttled', 'offline', 'server', 'refused', 'save-failed'] as const) {
      expect(render({ phase: 'stopped', problem })).not.toMatch(/[\u2013\u2014]/);
    }
  });
});
