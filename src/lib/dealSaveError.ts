// LT.DEAL-SAVE-PHONE: what the user is told when a deal percentage is not accepted by the account.
// A refused write rolls the value back on the screen; without a message the percentage just
// "falls back" and nothing says why.

/** The error's own code (Firestore's 'permission-denied', say), when it carries one. */
const codeOf = (err: unknown): string | undefined =>
  typeof (err as { code?: unknown } | null)?.code === 'string'
    ? (err as { code: string }).code
    : undefined;

/**
 * A sentence for a failed save of `subject` ("your deal percentage", "this set's deal
 * percentage"). A refusal by the rules is the likely one while the Firestore rules in the
 * Firebase project are older than the app (they have to be synced by hand), so it says so
 * and what to do, instead of the generic "no access, sign in again". `needs` names the fields
 * the rules must allow (the Edit form's save also carries a changed set number).
 */
export function dealSaveError(
  err: unknown,
  subject: string,
  keptOnDevice = false,
  needs = 'dealThreshold'
): string {
  const kept = keptOnDevice ? ' It is kept on this device and sent again when the app opens.' : '';
  if (codeOf(err) === 'permission-denied') {
    return `Firebase refused to save ${subject}. The Firestore rules in your Firebase project are probably older than this app: sync firestore.rules (it must allow ${needs}), then try again.${kept}`;
  }
  const detail = err instanceof Error && err.message ? ` ${err.message}` : '';
  return `Could not save ${subject}.${detail}${kept}`;
}
