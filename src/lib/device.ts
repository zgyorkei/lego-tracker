/**
 * Which kind of device the page is open on (LT.PHONE.SERVICE-LINE-HIDE).
 *
 * The local service (service/, desktop-kit) runs on a PC, so a phone or a tablet can never have one. Text that only
 * makes sense on a PC ("The local service is not running on this PC") is hidden there. The decision is the DEVICE, never
 * the window width: the Chrome app on a PC in a narrow window acts exactly like the desktop app and keeps its text.
 *
 * Pure: `isPhoneDevice` takes what the browser says (`DeviceEnv`), `readDeviceEnv` reads it, `onPhoneDevice` is both.
 */
export interface DeviceEnv {
  /** `navigator.userAgent`. */
  userAgent?: string;
  /** `navigator.userAgentData?.mobile` (Chromium's own answer). */
  uaMobile?: boolean;
  /** `navigator.platform`. */
  platform?: string;
  /** `navigator.maxTouchPoints`. */
  maxTouchPoints?: number;
  /** `matchMedia('(pointer: coarse)')`: the main input is a finger. */
  coarsePointer?: boolean;
  /** `matchMedia('(any-pointer: fine)')`: some input is a mouse, a trackpad or a pen. */
  anyFinePointer?: boolean;
}

/** The user agents of phones and tablets: Android (phones and tablets), iOS, and anything that says Mobile. */
const MOBILE_UA = /Android|iPhone|iPad|iPod|Mobi/i;

/**
 * Whether this is a phone or a tablet: touch-first, with no mouse or trackpad, or a mobile user agent.
 *
 * - Chromium's `userAgentData.mobile`, or a mobile user agent (Android, iPhone, iPad, iPod, "Mobile").
 * - iPadOS asks for desktop sites by default and sends a Mac user agent, but a Mac has no touch points.
 * - Android's "Desktop site" sends a Linux PC's user agent, but the device has only a coarse pointer and no fine one.
 *   That last check is not made for a Windows or ChromeOS user agent: a touch-only Windows tablet can run the service.
 */
export function isPhoneDevice(env: DeviceEnv): boolean {
  if (env.uaMobile === true) return true;
  const ua = env.userAgent ?? '';
  if (MOBILE_UA.test(ua)) return true;
  if (env.platform === 'MacIntel' && (env.maxTouchPoints ?? 0) > 1) return true;
  if (/Windows NT|CrOS/.test(ua)) return false;
  return env.coarsePointer === true && env.anyFinePointer === false;
}

type NavigatorWithData = Navigator & { userAgentData?: { mobile?: boolean } };

/** What this browser says about the device. Empty outside a browser (a test, the server), which is not a phone. */
export function readDeviceEnv(): DeviceEnv {
  if (typeof navigator === 'undefined') return {};
  const nav = navigator as NavigatorWithData;
  const media = (query: string): boolean | undefined =>
    typeof matchMedia === 'function' ? matchMedia(query).matches : undefined;
  return {
    userAgent: nav.userAgent,
    uaMobile: nav.userAgentData?.mobile,
    platform: nav.platform,
    maxTouchPoints: nav.maxTouchPoints,
    coarsePointer: media('(pointer: coarse)'),
    anyFinePointer: media('(any-pointer: fine)'),
  };
}

/** Whether the page is open on a phone or a tablet (a PC window of any width is not). */
export const onPhoneDevice = (): boolean => isPhoneDevice(readDeviceEnv());
