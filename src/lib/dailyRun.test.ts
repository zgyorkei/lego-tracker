import { describe, expect, it } from 'vitest';
import { quotaDay } from './dailyRun';

describe('quotaDay', () => {
  it('starts the refresh day at 04:00 local', () => {
    expect(quotaDay(new Date(2026, 10, 5, 3, 59))).toBe('2026-11-04');
    expect(quotaDay(new Date(2026, 10, 5, 4, 0))).toBe('2026-11-05');
    expect(quotaDay(new Date(2026, 0, 1, 2, 0))).toBe('2025-12-31');
  });
});
