import { describe, expect, it } from 'vitest';
import type { MarketPrices, PriceSource } from '../types';
import { priceRefreshWrites } from './priceRefresh';

const source = (id: string): PriceSource => ({
  id,
  name: id,
  urlTemplate: `https://${id}.example/s?q={setNumber}`,
  currency: 'EUR',
  color: '#000000',
});

describe('priceRefreshWrites', () => {
  const prices: MarketPrices = {
    exchangeRate: 400,
    shopA: {
      price: 10,
      priceHuf: 4000,
      title: 'LEGO Promotional Polybag 633412',
      image: 'https://a/i.png',
    },
    error: false,
  };

  it('writes both columns per source that answered, and the exchange rate', () => {
    const { historyEntry } = priceRefreshWrites(
      { name: 'Castle', setNumber: '10305', productImage: 'https://x/y.png' },
      prices,
      [source('shopA'), source('shopB')],
      '2026-12-01'
    );
    expect(historyEntry).toEqual({
      date: '2026-12-01',
      exchangeRate: 400,
      shopAPrice: 10,
      shopAPriceHuf: 4000,
    });
  });

  it("keeps a real name and image, and fills a placeholder from the shop's listing", () => {
    const real = priceRefreshWrites(
      { name: 'Castle', setNumber: '633412', productImage: 'https://x/y.png' },
      prices,
      [source('shopA')],
      '2026-12-01',
      123
    ).setUpdate;
    expect(real).toEqual({ marketPrices: prices, lastPricesRefreshTime: 123 });

    const placeholder = priceRefreshWrites(
      { name: '633412', setNumber: '633412', productImage: null },
      prices,
      [source('shopA')],
      '2026-12-01',
      123
    ).setUpdate;
    expect(placeholder.name).toBeTruthy();
    expect(placeholder.name).not.toBe('633412');
    expect(placeholder.productImage).toBe('https://a/i.png');
  });
});
