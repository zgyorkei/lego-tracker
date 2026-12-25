import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SET_UPDATABLE_FIELDS } from '../../lib/data/setFields';
import { checkOp } from '../../lib/data/ops';
import { themeFill, themeUpdate, wantsTheme } from './theme';

describe('themeFill', () => {
  it('files a set with no theme under the theme found', () => {
    expect(themeFill({}, 'Star Wars')).toEqual({ theme: 'Star Wars' });
    expect(themeFill({ theme: '' }, 'Star Wars')).toEqual({ theme: 'Star Wars' });
    expect(themeFill({ theme: '  ' }, 'Star Wars')).toEqual({ theme: 'Star Wars' });
  });

  it('groups what it files, as the Brickset reader does', () => {
    expect(themeFill({}, 'DC Comics Super Heroes')).toEqual({ theme: 'DC / Batman' });
  });

  it('writes nothing when the set has a theme: the choice of the user wins', () => {
    expect(themeFill({ theme: 'My shelf' }, 'Star Wars')).toBeNull();
    expect(themeFill({ theme: 'star wars' }, 'Star Wars')).toBeNull();
  });

  it('writes nothing when the lookup found no theme', () => {
    expect(themeFill({}, '')).toBeNull();
    expect(themeFill({}, undefined)).toBeNull();
    expect(themeFill({}, null)).toBeNull();
    expect(themeFill({}, 7)).toBeNull();
  });
});

describe('wantsTheme', () => {
  it('is true only for a set with no theme, so the lookup reads no page for the others', () => {
    expect(wantsTheme({})).toBe(true);
    expect(wantsTheme({ theme: '' })).toBe(true);
    expect(wantsTheme({ theme: 'Icons' })).toBe(false);
  });
});

describe('themeUpdate', () => {
  it('saves the theme the user chose', () => {
    expect(themeUpdate({}, 'Star Wars')).toEqual({ theme: 'Star Wars' });
    expect(themeUpdate({ theme: 'Icons' }, 'Technic')).toEqual({ theme: 'Technic' });
  });

  it('uses the spelling the collection has', () => {
    expect(themeUpdate({}, 'ideas', ['IDEAS'])).toEqual({ theme: 'IDEAS' });
  });

  it('writes nothing for the theme the set already has', () => {
    expect(themeUpdate({ theme: 'IDEAS' }, 'ideas', ['IDEAS'])).toBeNull();
    expect(themeUpdate({}, '')).toBeNull();
    expect(themeUpdate({}, '   ')).toBeNull();
  });

  it('clears the theme for an empty entry, so a refresh files it again', () => {
    expect(themeUpdate({ theme: 'My shelf' }, '')).toEqual({ theme: '' });
  });
});

describe('saving a theme takes the path of the other editable fields', () => {
  it('theme is an updatable set field, which the sets update rule lists too', () => {
    expect(SET_UPDATABLE_FIELDS).toContain('theme');
    const rules = readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8');
    const hasOnly = rules.match(/affectedKeys\(\)\.hasOnly\(\[([^\]]*)\]\)/g) ?? [];
    expect(hasOnly.some((line) => line.includes("'theme'"))).toBe(true);
  });

  it('the rules bound the theme to a short text', () => {
    const rules = readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8');
    expect(rules).toContain('data.theme is string && data.theme.size() <= 60');
  });

  it('a Drive batch may carry it', () => {
    const checked = checkOp({
      type: 'update',
      id: 'A'.repeat(20),
      fields: themeUpdate({}, 'Icons') ?? {},
    });
    expect('op' in checked).toBe(true);
    expect('reason' in checked).toBe(false);
  });
});
