import { describe, expect, it } from 'vitest';
import { addressOfView, viewFromPath, type AppView } from './viewRoute';

// LT.PHONE.SETTINGS.MAKE (the user's answer 10): each view has an address, so Back returns to the sets.
describe('the addresses of the views', () => {
  it.each<[string, AppView]>([
    ['/', 'sets'],
    ['', 'sets'],
    ['/settings', 'settings'],
    ['/settings/', 'settings'],
    ['/magazines', 'magazines'],
    ['/deals', 'deals'],
  ])('reads %s as the %s view', (path, view) => {
    expect(viewFromPath(path)).toBe(view);
  });

  it('reads anything else as the sets list, never a guess', () => {
    for (const path of [
      '/set',
      '/settingsx',
      '/settings/more',
      '/deals/1',
      '/registry/abc',
      '/index.html',
    ]) {
      expect(viewFromPath(path)).toBe('sets');
    }
  });

  it('writes the address of each view and gives back the same view', () => {
    for (const view of ['sets', 'magazines', 'deals', 'settings'] as const) {
      expect(viewFromPath(addressOfView(view))).toBe(view);
    }
    expect(addressOfView('sets')).toBe('/');
    expect(addressOfView('settings')).toBe('/settings');
  });

  it('keeps the query and the hash the page already has', () => {
    expect(addressOfView('deals', '?utm=1', '#top')).toBe('/deals?utm=1#top');
    expect(addressOfView('sets', '?utm=1')).toBe('/?utm=1');
  });
});
