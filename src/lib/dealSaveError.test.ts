import { describe, expect, it } from 'vitest';
import { dealSaveError } from './dealSaveError';

// LT.DEAL-SAVE-PHONE: a refused save has to be said, not left to fall back quietly.
describe('dealSaveError', () => {
  it('names the rules when Firestore refuses the write', () => {
    const err = Object.assign(new Error('Missing or insufficient permissions.'), {
      code: 'permission-denied',
    });
    const message = dealSaveError(err, 'your deal percentage');
    expect(message).toContain('refused to save your deal percentage');
    expect(message).toContain('firestore.rules');
    expect(message).toContain('dealThreshold');
  });

  // LT.SET-EDIT: the Edit form's save may also carry a changed set number, so the rules must allow
  // that field too; the message names whatever fields the caller needs.
  it('names the fields the rules must allow, as the caller says', () => {
    const err = Object.assign(new Error('Missing or insufficient permissions.'), {
      code: 'permission-denied',
    });
    const message = dealSaveError(
      err,
      'the changes to this set',
      false,
      'setNumber and dealThreshold'
    );
    expect(message).toContain('refused to save the changes to this set');
    expect(message).toContain('(it must allow setNumber and dealThreshold)');
    // the default is the deal percentage alone, as before
    expect(dealSaveError(err, 'your deal percentage')).toContain('(it must allow dealThreshold)');
  });

  it('does not name the rules for a failure that is not a refusal, whatever the caller needs', () => {
    expect(
      dealSaveError(
        new Error('The client is offline.'),
        'the changes to this set',
        false,
        'setNumber'
      )
    ).toBe('Could not save the changes to this set. The client is offline.');
  });

  it('says what went wrong for any other failure', () => {
    expect(dealSaveError(new Error('The client is offline.'), "this set's deal percentage")).toBe(
      "Could not save this set's deal percentage. The client is offline."
    );
  });

  it('copes with a failure that is not an Error', () => {
    expect(dealSaveError('nope', 'your deal percentage')).toBe(
      'Could not save your deal percentage.'
    );
    expect(dealSaveError(null, 'your deal percentage')).toBe(
      'Could not save your deal percentage.'
    );
  });

  it('says the value is kept on the device only when it is', () => {
    expect(dealSaveError(new Error('x'), 'your deal percentage', true)).toContain(
      'kept on this device'
    );
    expect(dealSaveError(new Error('x'), 'your deal percentage')).not.toContain('kept on this');
  });
});
