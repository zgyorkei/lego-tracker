import React from 'react';
import { AlertCircle, AlertTriangle, CheckCircle, Info, X } from 'lucide-react';
import type { LookupNote, LookupTone } from '../lib/lookupFeedback';

// LT.PHONE.LOOKUP-FEEDBACK: the line on a set card that says how its last lookup ended (the PC found data, the PC
// found nothing, the website's route was used and why, or it failed). Hook-free: SetCard keeps the note in state,
// this only draws it, so the markup is tested by calling it.

const TONE: Record<LookupTone, { box: string; icon: React.ReactNode; label: string }> = {
  ok: {
    box: 'border-green-200 bg-green-50 text-green-800',
    icon: <CheckCircle size={14} aria-hidden="true" className="mt-0.5 flex-none" />,
    label: 'Lookup done',
  },
  empty: {
    box: 'border-gray-300 bg-gray-50 text-gray-800',
    icon: <Info size={14} aria-hidden="true" className="mt-0.5 flex-none" />,
    label: 'Lookup found nothing',
  },
  warn: {
    box: 'border-amber-300 bg-amber-50 text-amber-900',
    icon: <AlertTriangle size={14} aria-hidden="true" className="mt-0.5 flex-none" />,
    label: 'Lookup used another way',
  },
  error: {
    box: 'border-red-300 bg-red-50 text-red-800',
    icon: <AlertCircle size={14} aria-hidden="true" className="mt-0.5 flex-none" />,
    label: 'Lookup failed',
  },
};

export function LookupNoteView({
  note,
  onDismiss,
}: {
  note: LookupNote;
  onDismiss: () => void;
}): React.ReactElement {
  const tone = TONE[note.tone];
  return (
    <div
      role={note.tone === 'error' ? 'alert' : 'status'}
      data-lookup-note={note.kind}
      data-tone={note.tone}
      className={`mt-2 flex items-start gap-1.5 rounded-lg border px-2 py-1.5 text-xs font-medium leading-snug ${tone.box}`}
    >
      {tone.icon}
      <p className="min-w-0 flex-1 break-words">
        <span className="sr-only">{tone.label}: </span>
        {note.text}
      </p>
      <button
        type="button"
        onClick={onDismiss}
        className="flex-none rounded p-0.5 opacity-70 hover:opacity-100"
        aria-label="Dismiss lookup message"
        title="Dismiss"
      >
        <X size={14} aria-hidden="true" />
      </button>
    </div>
  );
}
