// A system notification from the page (LT.MAGAZINES.MAKE). The app never asks for the permission by itself: only a
// click does (requestNoticePermission), as the retiring notices keep it.
//
// Through the service worker when one controls the page: Android's Chrome shows no `new Notification`, and the
// worker opens the notice's own address on a tap (pwa-kit's notificationclick, enabled in src/sw.ts). Without a
// worker (dev, a browser without one) a plain Notification, whose click brings this window forward.

export type NoticePermission = NotificationPermission | 'unsupported';

export const noticePermission = (): NoticePermission =>
  typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;

/** Asks for the permission; call it from a click only. */
export async function requestNoticePermission(): Promise<NoticePermission> {
  if (typeof Notification === 'undefined') return 'unsupported';
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export interface SystemNotice {
  title: string;
  body: string;
  /** One notice per tag: a newer one with the same tag replaces it. */
  tag: string;
  /** The app's own path a tap opens ("/?open=magazines"). */
  url: string;
  /** A tap on a notice shown without the worker (this window comes forward first). */
  onClick?: () => void;
}

const ICON = '/icons/icon-192.png';

/** Shows a notice when the permission is granted; says whether one showed. Never throws. */
export async function showSystemNotice(n: SystemNotice): Promise<boolean> {
  if (noticePermission() !== 'granted') return false;
  const options: NotificationOptions = {
    body: n.body,
    tag: n.tag,
    icon: ICON,
    data: { url: n.url },
  };
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg?.active) {
      await reg.showNotification(n.title, options);
      return true;
    }
  } catch {
    // No worker to show it: try the page's own below.
  }
  try {
    const shown = new Notification(n.title, options);
    shown.onclick = () => {
      window.focus();
      n.onClick?.();
      shown.close();
    };
    return true;
  } catch (e) {
    console.warn('Could not show the notification', e);
    return false;
  }
}
