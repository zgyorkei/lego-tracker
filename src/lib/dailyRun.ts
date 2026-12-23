// The daily 04:00 price refresh: which "refresh day" it is (the local service's
// run, service/refresh.ts, counts its days by it). The page's own 04:00
// scheduler belonged to the retired Electron desktop app and is gone.

/**
 * The refresh day for a time: it starts at 04:00 local, so 00:00-03:59 still
 * counts as the previous day. The run therefore fires at 4AM, or on the first
 * check after it if the PC was off then.
 */
export function quotaDay(now: Date): string {
  const shifted = new Date(now.getTime() - 4 * 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${shifted.getFullYear()}-${pad(shifted.getMonth() + 1)}-${pad(shifted.getDate())}`;
}
