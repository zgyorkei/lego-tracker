import { describe, expect, it } from 'vitest';
import { parseTypedThreshold, typedNumber } from './deals';

// LT.DEAL-SAVE-PHONE: what a phone keyboard leaves in the percentage field must be accepted
// (the field used to be type="number", which hands back "" for "12," and "30%").
describe('typedNumber', () => {
  it('reads plain digits, with spaces and a percent sign around them', () => {
    expect(typedNumber('35')).toBe(35);
    expect(typedNumber(' 35 ')).toBe(35);
    expect(typedNumber('30%')).toBe(30);
    expect(typedNumber('30 %')).toBe(30);
    expect(typedNumber('3 0')).toBe(30);
  });

  it('reads a decimal with a comma or a point', () => {
    expect(typedNumber('12,5')).toBe(12.5);
    expect(typedNumber('12.5')).toBe(12.5);
  });

  it('gives null for an unfinished or empty entry and for anything that is not a number', () => {
    expect(typedNumber('')).toBeNull();
    expect(typedNumber('12,')).toBeNull();
    expect(typedNumber('%')).toBeNull();
    expect(typedNumber('abc')).toBeNull();
    expect(typedNumber('-5')).toBeNull();
    expect(typedNumber('1,2,3')).toBeNull();
  });
});

describe('parseTypedThreshold', () => {
  it('accepts what rounds to a whole percentage from 1 to 90', () => {
    expect(parseTypedThreshold('35')).toBe(35);
    expect(parseTypedThreshold('30%')).toBe(30);
    expect(parseTypedThreshold('12,5')).toBe(13);
    expect(parseTypedThreshold('1')).toBe(1);
    expect(parseTypedThreshold('90')).toBe(90);
  });

  it('does not count a half-typed or out-of-range entry', () => {
    expect(parseTypedThreshold('12,')).toBeNull();
    expect(parseTypedThreshold('')).toBeNull();
    expect(parseTypedThreshold('0')).toBeNull();
    expect(parseTypedThreshold('120')).toBeNull();
  });
});
