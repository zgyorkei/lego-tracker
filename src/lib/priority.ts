import type { LegoSet, Priority } from '../types';

/** The three priorities, in the order the add form and the card's picker show them. */
export const PRIORITIES: readonly Priority[] = ['low', 'medium', 'high'];

/** The colours of the chosen priority (the add form's buttons and the card's badge). */
export const PRIORITY_ACTIVE_CLASS: Record<Priority, string> = {
  high: 'bg-red-500 text-white',
  medium: 'bg-orange-400 text-white',
  low: 'bg-gray-400 text-white',
};

/** The colours for a set's priority; a set doc with none (an old one) gets the low colours, as its badge always had. */
export const priorityClass = (priority: Priority | undefined): string =>
  priority === 'high' || priority === 'medium'
    ? PRIORITY_ACTIVE_CLASS[priority]
    : PRIORITY_ACTIVE_CLASS.low;

/**
 * The update that gives a set another priority, saved through the same
 * `onUpdate` / `updateSet` path as the card's other editable fields (`priority`
 * is in SET_UPDATABLE_FIELDS and the sets update rule). `null` when there is
 * nothing to save: the set already has that priority, or the value is not one.
 */
export function priorityUpdate(
  set: Pick<LegoSet, 'priority'>,
  next: Priority
): Pick<LegoSet, 'priority'> | null {
  if (!PRIORITIES.includes(next)) return null;
  if (set.priority === next) return null;
  return { priority: next };
}
