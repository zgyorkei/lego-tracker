import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { LookupNote, LookupTone } from '../lib/lookupFeedback';
import { LookupNoteView } from './LookupNoteLine';

const render = (note: LookupNote) =>
  renderToStaticMarkup(createElement(LookupNoteView, { note, onDismiss: () => {} }));

const note = (
  tone: LookupTone,
  text = 'Your PC looked up 75192-1 and found its details.'
): LookupNote => ({
  kind: 'details',
  tone,
  text,
});

describe('the lookup note on a set card', () => {
  it('shows the sentence, the kind and the tone as data, and a Dismiss button', () => {
    const html = render(note('ok'));
    expect(html).toContain('data-lookup-note="details"');
    expect(html).toContain('data-tone="ok"');
    expect(html).toContain('Your PC looked up 75192-1 and found its details.');
    expect(html).toContain('aria-label="Dismiss lookup message"');
    expect(html).toContain('type="button"');
  });

  it('an error is an alert, the rest are polite status lines', () => {
    expect(render(note('error'))).toContain('role="alert"');
    for (const tone of ['ok', 'empty', 'warn'] as const) {
      const html = render(note(tone));
      expect(html).toContain('role="status"');
      expect(html).not.toContain('role="alert"');
    }
  });

  it('says the outcome in words for a screen reader, not by colour alone', () => {
    expect(render(note('ok'))).toContain('Lookup done: ');
    expect(render(note('empty'))).toContain('Lookup found nothing: ');
    expect(render(note('warn'))).toContain('Lookup used another way: ');
    expect(render(note('error'))).toContain('Lookup failed: ');
  });

  it('colours each tone differently', () => {
    const boxes = (['ok', 'empty', 'warn', 'error'] as const).map(
      (t) => /border-(\w+)-\d+/.exec(render(note(t)))?.[1]
    );
    expect(new Set(boxes).size).toBe(4);
  });

  it('puts the words in the page as text, escaped', () => {
    const html = render(note('error', 'Your PC tried and failed: <b>x</b>'));
    expect(html).toContain('&lt;b&gt;x&lt;/b&gt;');
    expect(html).not.toContain('<b>x</b>');
  });
});
