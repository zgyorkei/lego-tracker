// Firestore's SDK keeps a write that the server does not answer (offline, or the
// free quota used up) pending: the promise stays open while the change is already
// shown from the local copy and is sent when the server answers. A batch refresh
// that awaits those writes would stay "busy" without a word for as long as that
// takes (LT.FIRESTORE-QUOTA.FIX-8), so it waits a little and then says so.

import { quotaResumeAt, resumeClock } from './quotaReset';

/** How long a batch refresh waits for its writes to be confirmed before it says they are pending. */
export const PENDING_WRITES_NOTICE_MS = 20_000;

/**
 * The writes' settled results, or 'pending' when `ms` pass with some still
 * unanswered. The writes carry on in the background either way; a settled
 * result that arrives after 'pending' is not lost, only not awaited.
 */
export async function settleOrPending<T>(
  writes: Promise<PromiseSettledResult<T>[]>,
  ms: number = PENDING_WRITES_NOTICE_MS
): Promise<PromiseSettledResult<T>[] | 'pending'> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const pending = new Promise<'pending'>((resolve) => {
    timer = setTimeout(() => resolve('pending'), ms);
  });
  try {
    return await Promise.race([writes, pending]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * What to tell the user when the writes are still pending: the prices are shown
 * and kept on this device, and go to Firebase when it answers. The free quota is
 * the usual reason, so the time it is back is named, without claiming it is the
 * cause.
 */
export function pendingWritesMessage(
  now: Date = new Date(),
  locale?: string,
  timeZone?: string
): string {
  const clock = resumeClock(quotaResumeAt(now), now, locale, timeZone);
  return `Firebase has not confirmed the new prices yet. They are saved on this device and are sent when Firebase answers; if its free daily quota is used up, that is after the reset, about ${clock}.`;
}
