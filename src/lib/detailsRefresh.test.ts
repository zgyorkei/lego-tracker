import { describe, expect, it } from 'vitest';
import { detailsRefreshWrites, wantsMinifigures } from './detailsRefresh';

describe('detailsRefreshWrites', () => {
  const set = { name: 'Castle', setNumber: '10305', legoUrl: null, legoPriceHuf: 0 };

  it('writes nothing for no answer, or an answer without a price field', () => {
    expect(detailsRefreshWrites(set, null)).toBeNull();
    expect(detailsRefreshWrites(set, { name: 'Lion Knights' })).toBeNull();
  });

  it("writes the lookup's details, as the page's refresh always has", () => {
    expect(
      detailsRefreshWrites(
        set,
        {
          name: "Lion Knights' Castle",
          priceHuf: 159990,
          image: 'https://img/castle.png',
          url: 'https://www.lego.com/hu-hu/product/10305',
          releaseDate: '2022-08-03',
        },
        123
      )
    ).toEqual({
      name: "Lion Knights' Castle",
      productImage: 'https://img/castle.png',
      legoUrl: 'https://www.lego.com/hu-hu/product/10305',
      legoPriceError: false,
      isTemporary: false,
      releaseDate: '2022-08-03',
      hasFetchedLegoInfo: true,
      lastLegoPriceRefreshTime: 123,
      legoPriceHuf: 159990,
    });
  });

  it('keeps a real name, the stored address and a known price when the lookup has none', () => {
    const update = detailsRefreshWrites(
      { name: 'Castle', setNumber: '633412', legoUrl: 'https://kept', legoPriceHuf: 4990 },
      { name: '633412-1', priceHuf: 0, image: null, isTemporary: true },
      1
    );
    expect(update).toMatchObject({
      name: 'Castle',
      legoUrl: 'https://kept',
      isTemporary: true,
      releaseDate: null,
    });
    expect(update).not.toHaveProperty('productImage');
    expect(update).not.toHaveProperty('legoPriceHuf');
  });

  it('writes a zero price for a set that has none yet', () => {
    expect(detailsRefreshWrites(set, { name: 'Castle', priceHuf: 0 })?.legoPriceHuf).toBe(0);
  });

  describe('the theme (LT.THEME-FILTER)', () => {
    const answer = { name: 'Castle', priceHuf: 1, theme: 'Icons' };

    it('files a set with no theme under the one the lookup found', () => {
      expect(detailsRefreshWrites(set, answer)?.theme).toBe('Icons');
      expect(detailsRefreshWrites({ ...set, theme: '' }, answer)?.theme).toBe('Icons');
    });

    it('never overwrites a theme the set has, the user own choice included', () => {
      const update = detailsRefreshWrites({ ...set, theme: 'My shelf' }, answer);
      expect(update).not.toHaveProperty('theme');
      expect(update).toMatchObject({ hasFetchedLegoInfo: true });
    });

    it('adds nothing when the lookup found none or did not read one', () => {
      expect(detailsRefreshWrites(set, { name: 'Castle', priceHuf: 1 })).not.toHaveProperty(
        'theme'
      );
      expect(detailsRefreshWrites(set, { ...answer, theme: '' })).not.toHaveProperty('theme');
      expect(detailsRefreshWrites(set, { ...answer, theme: null })).not.toHaveProperty('theme');
    });
  });
});

describe('wantsMinifigures', () => {
  it('reads minifigures for a series, by either name, or a long item number', () => {
    expect(wantsMinifigures({ name: 'Castle', setNumber: '10305' }, 'Castle')).toBe(false);
    expect(wantsMinifigures({ name: 'Castle', setNumber: '10305' }, 'Minifigures Series 25')).toBe(
      true
    );
    expect(wantsMinifigures({ name: 'Minifigure pack', setNumber: '71045' }, '')).toBe(true);
    expect(wantsMinifigures({ name: 'Polybag', setNumber: '633412' }, 'Polybag')).toBe(true);
  });
});
