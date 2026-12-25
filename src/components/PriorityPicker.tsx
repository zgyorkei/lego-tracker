import type { Priority } from '../types';
import { PRIORITIES, PRIORITY_ACTIVE_CLASS } from '../lib/priority';

interface PriorityPickerProps {
  /** The chosen priority; none is marked for a set doc that has none. */
  value: Priority | undefined;
  onChange: (priority: Priority) => void;
  disabled?: boolean;
  /** Names the group for assistive technology. */
  label?: string;
}

/**
 * The low / medium / high control: the add form's own buttons, shared with the
 * card's priority dialog so a set's priority is chosen the same way when it is
 * added and when it is changed later.
 */
export function PriorityPicker({
  value,
  onChange,
  disabled = false,
  label = 'Priority',
}: PriorityPickerProps) {
  return (
    <div role="group" aria-label={label} className="grid grid-cols-3 gap-2">
      {PRIORITIES.map((p) => (
        <button
          key={p}
          type="button"
          disabled={disabled}
          aria-pressed={value === p}
          onClick={() => onChange(p)}
          className={`py-2 px-1 rounded-lg border-2 border-black font-black text-[10px] uppercase transition-all ${
            value === p ? PRIORITY_ACTIVE_CLASS[p] : 'bg-white text-gray-500 hover:bg-gray-50'
          }`}
        >
          {p}
        </button>
      ))}
    </div>
  );
}
