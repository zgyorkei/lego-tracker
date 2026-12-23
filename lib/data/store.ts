// The records the Drive mailbox carries between a website and the copy that
// publishes it (lib/drive/layout.ts, lib/data/ops.ts, src/data/driveBackend.ts,
// src/data/driveOverlay.ts): a set as stored and a price-history row.
//
// The local-first reducer that used to live here (the Electron desktop app's
// copy of an account: per-field dirty tracking, holds, pushes, history cursors)
// went with that app (CHROME.RETIRE, LT.FIRESTORE-QUOTA.FIX-9); read it in git
// history.

/** A set as stored: its Firestore fields with dates as ISO strings, never `userId`. */
export type SetRecord = { id: string } & Record<string, unknown>;

/** One price-history row: `date` plus per-source price columns. */
export type HistoryRow = { id: string; date: string } & Record<string, unknown>;

const byDateThenId = (a: HistoryRow, b: HistoryRow) =>
  a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

/** Rows are append-only: the union by id, oldest first. A row already held is kept as it is. */
export function mergeHistory(existing: HistoryRow[], incoming: HistoryRow[]): HistoryRow[] {
  const byId = new Map(existing.map((r) => [r.id, r]));
  for (const r of incoming) if (!byId.has(r.id)) byId.set(r.id, r);
  return [...byId.values()].sort(byDateThenId);
}
