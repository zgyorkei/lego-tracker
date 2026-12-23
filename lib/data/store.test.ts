import { describe, expect, it } from 'vitest';
import { mergeHistory } from './store';

describe('mergeHistory', () => {
  it('unions rows by id, oldest first, keeping a row already held', () => {
    const a = { id: 'a', date: '2026-01-02', x: 1 };
    const b = { id: 'b', date: '2026-01-01' };
    const c = { id: 'c', date: '2026-01-02' };
    expect(mergeHistory([a], [b, c, { id: 'a', date: '2026-01-02', x: 2 }])).toEqual([b, a, c]);
  });
});
