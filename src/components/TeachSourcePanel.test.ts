import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { PriceSource } from '../types';
import { GEMINI_MISSING_NOTE, TeachSourcePanel } from './TeachSourcePanel';

const source = {
  id: 'source-1',
  name: 'Shop',
  urlTemplate: 'https://shop.example/s?q={setNumber}',
  currency: 'EUR',
  color: '#123456',
} as PriceSource;

const render = (geminiMissing?: boolean, phone?: boolean) =>
  renderToStaticMarkup(
    createElement(TeachSourcePanel, {
      source,
      sampleSetNumbers: ['31393'],
      onSave: () => {},
      geminiMissing,
      phone,
    })
  );

describe('the Teach panel', () => {
  it('offers to teach the shop', () => {
    const html = render();
    expect(html).toContain('>Teach</button>');
    expect(html).not.toContain('GEMINI_API_KEY');
  });

  it('says where the key comes from when the service has none, with no button and no key field', () => {
    const html = render(true);
    expect(html).toContain(GEMINI_MISSING_NOTE);
    expect(html).toContain('Not taught yet');
    expect(html).not.toContain('<button');
    expect(html).not.toContain('<input');
  });

  it('shows nothing on a phone or a tablet: it has no local service to teach with (LT.PHONE.SERVICE-LINE-HIDE)', () => {
    expect(render(false, true)).toBe('');
    // Not the Gemini note either: it names "this PC".
    expect(render(true, true)).toBe('');
  });

  it('keeps the button and the note on a PC (a node run, told or not, is not a phone)', () => {
    expect(render(false, false)).toContain('>Teach</button>');
    expect(render(true, false)).toContain(GEMINI_MISSING_NOTE);
  });
});
