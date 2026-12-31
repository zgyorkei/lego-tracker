import { describe, expect, it } from 'vitest';
import { isPhoneDevice, onPhoneDevice, readDeviceEnv } from './device';

// LT.PHONE.SERVICE-LINE-HIDE: the local service runs on a PC, so a phone or a tablet never has one and the page
// hides what only makes sense on a PC. The decision is the device, never the window's width.
const ANDROID_PHONE =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const ANDROID_TABLET =
  'Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const ANDROID_DESKTOP_SITE =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const IPAD_DESKTOP_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
const WINDOWS_EDGE =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0';
const MAC_SAFARI = IPAD_DESKTOP_UA;

describe('isPhoneDevice: phones and tablets', () => {
  it('knows an Android phone and an Android tablet by the user agent', () => {
    expect(isPhoneDevice({ userAgent: ANDROID_PHONE })).toBe(true);
    expect(isPhoneDevice({ userAgent: ANDROID_TABLET })).toBe(true);
  });

  it('knows an iPhone and an iPad by the user agent', () => {
    expect(isPhoneDevice({ userAgent: IPHONE })).toBe(true);
    expect(isPhoneDevice({ userAgent: 'Mozilla/5.0 (iPad; CPU OS 18_1 like Mac OS X)' })).toBe(
      true
    );
  });

  it("trusts Chromium's own mobile flag", () => {
    expect(isPhoneDevice({ uaMobile: true })).toBe(true);
    expect(isPhoneDevice({ userAgent: WINDOWS_EDGE, uaMobile: true })).toBe(true);
  });

  it('knows an iPad that sends the Mac user agent by its touch points', () => {
    expect(
      isPhoneDevice({ userAgent: IPAD_DESKTOP_UA, platform: 'MacIntel', maxTouchPoints: 5 })
    ).toBe(true);
  });

  it('knows a phone asked for the desktop site: a Linux PC agent with a finger only', () => {
    expect(
      isPhoneDevice({
        userAgent: ANDROID_DESKTOP_SITE,
        uaMobile: false,
        coarsePointer: true,
        anyFinePointer: false,
      })
    ).toBe(true);
  });
});

describe('isPhoneDevice: a PC, whatever the window', () => {
  it('is not a phone: Edge or Chrome on Windows (the Chrome app, in a window of any width)', () => {
    expect(isPhoneDevice({ userAgent: WINDOWS_EDGE })).toBe(false);
    expect(
      isPhoneDevice({
        userAgent: WINDOWS_EDGE,
        uaMobile: false,
        platform: 'Win32',
        maxTouchPoints: 0,
        coarsePointer: false,
        anyFinePointer: true,
      })
    ).toBe(false);
  });

  it('is not a phone: a Mac, with no touch points', () => {
    expect(isPhoneDevice({ userAgent: MAC_SAFARI, platform: 'MacIntel', maxTouchPoints: 0 })).toBe(
      false
    );
  });

  it('is not a phone: a PC with a touch screen and a mouse', () => {
    expect(
      isPhoneDevice({
        userAgent: WINDOWS_EDGE,
        maxTouchPoints: 10,
        coarsePointer: false,
        anyFinePointer: true,
      })
    ).toBe(false);
    // A Linux PC with a touch screen and a trackpad too.
    expect(
      isPhoneDevice({
        userAgent: ANDROID_DESKTOP_SITE,
        maxTouchPoints: 10,
        coarsePointer: true,
        anyFinePointer: true,
      })
    ).toBe(false);
  });

  it('is not a phone: a Windows tablet with no mouse, which can run the service', () => {
    expect(
      isPhoneDevice({
        userAgent: WINDOWS_EDGE,
        maxTouchPoints: 10,
        coarsePointer: true,
        anyFinePointer: false,
      })
    ).toBe(false);
  });

  it('does not guess without an answer: nothing known is not a phone', () => {
    expect(isPhoneDevice({})).toBe(false);
    expect(isPhoneDevice({ coarsePointer: true })).toBe(false);
  });
});

describe('reading the browser', () => {
  it('reads nothing outside a browser (the spec run, a server), which is not a phone', () => {
    // vitest runs in node: no matchMedia, and node's own navigator is no mobile agent.
    expect(readDeviceEnv().coarsePointer).toBeUndefined();
    expect(onPhoneDevice()).toBe(false);
  });
});
