import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { LegoSet } from '../types';
import { editDraftOf, type SetEditDraft } from '../lib/setEdit';
import { SetEditFormView } from './SetEditDialog';

// LT.SET-EDIT: the Edit form's markup and handlers. The view is hook-free, so it is called and its
// element tree walked (the repo has no jsdom), like ThemePicker.test.ts.

type ElProps = {
  id?: string;
  type?: string;
  role?: string;
  name?: string;
  value?: string;
  checked?: boolean;
  maxLength?: number;
  htmlFor?: string;
  'aria-invalid'?: boolean;
  'aria-describedby'?: string;
  onClick?: () => void;
  onChange?: (e: { target: { value: string } }) => void;
  onSubmit?: (e: { preventDefault: () => void }) => void;
  children?: ReactNode;
};

/** Every element of one type in the (hook-free) form's element tree. */
function elementsOf(node: ReactNode, type: string): ReactElement<ElProps>[] {
  const found: ReactElement<ElProps>[] = [];
  const walk = (n: ReactNode) => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (!isValidElement<{ children?: ReactNode }>(n)) return;
    if (n.type === type) found.push(n as ReactElement<ElProps>);
    walk(n.props.children);
  };
  walk(node);
  return found;
}

const textOf = (n: ReactNode): string => {
  if (n == null || typeof n === 'boolean') return '';
  if (typeof n === 'string' || typeof n === 'number') return String(n);
  if (Array.isArray(n)) return n.map(textOf).join('');
  if (isValidElement<{ children?: ReactNode }>(n)) return textOf(n.props.children);
  return '';
};

const planned: LegoSet = {
  id: 'A'.repeat(20),
  userId: 'u1',
  setNumber: '75192',
  name: 'Millennium Falcon',
  status: 'planned',
  priority: 'medium',
  legoPriceHuf: 249990,
  productImage: null,
  legoUrl: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  theme: 'Star Wars',
  hasFetchedLegoInfo: true,
};
const ordered: LegoSet = { ...planned, status: 'ordered', quantity: 2, orderedPriceHuf: 200000 };

const GLOBAL = 20;
type Props = Parameters<typeof SetEditFormView>[0];

const view = (set: LegoSet, over: Partial<Props> = {}) =>
  SetEditFormView({
    set,
    draft: editDraftOf(set, GLOBAL),
    errors: {},
    global: GLOBAL,
    themes: ['Star Wars', 'IDEAS'],
    priceSources: [],
    idPrefix: 'edit',
    onChange: () => {},
    onCancel: () => {},
    onSubmit: () => {},
    ...over,
  });

const draftWith = (set: LegoSet, over: Partial<SetEditDraft>): SetEditDraft => ({
  ...editDraftOf(set, GLOBAL),
  ...over,
});

const inputById = (tree: ReactNode, id: string) =>
  elementsOf(tree, 'input').find((i) => i.props.id === id);

describe('the Edit form', () => {
  it("opens with the set's own values in the fields", () => {
    const tree = view(planned);
    expect(inputById(tree, 'edit-number')?.props.value).toBe('75192');
    expect(inputById(tree, 'edit-name')?.props.value).toBe('Millennium Falcon');
    expect(inputById(tree, 'edit-theme')?.props.value).toBe('Star Wars');
  });

  it('offers the themes the collection uses while a theme is typed', () => {
    const [list] = elementsOf(view(planned), 'datalist');
    const values = elementsOf(list.props.children, 'option').map((o) => o.props.value);
    expect(values).toEqual(['Star Wars', 'IDEAS']);
    expect(inputById(view(planned), 'edit-theme')?.props.maxLength).toBe(60);
  });

  it('puts every text field behind a label of its own', () => {
    const tree = view(planned);
    const labels = elementsOf(tree, 'label').filter((l) => l.props.htmlFor);
    expect(labels.map((l) => [l.props.htmlFor, textOf(l.props.children)])).toEqual([
      ['edit-number', 'Set number'],
      ['edit-name', 'Name'],
      ['edit-theme', 'Theme'],
    ]);
  });

  it('shows the deal percentage choice for a planned set, and no quantity', () => {
    const tree = view(planned);
    const radios = elementsOf(tree, 'input').filter((i) => i.props.type === 'radio');
    expect(radios).toHaveLength(2);
    // the account's percentage is the chosen one while the set has no percentage of its own
    expect(radios.map((r) => r.props.checked)).toEqual([true, false]);
    expect(textOf(tree)).toContain('Use the global percentage');
    expect(inputById(tree, 'edit-quantity')).toBeUndefined();
  });

  it("marks the set's own percentage as the chosen one", () => {
    const own = { ...planned, dealThreshold: 35 };
    const radios = elementsOf(view(own), 'input').filter((i) => i.props.type === 'radio');
    expect(radios.map((r) => r.props.checked)).toEqual([false, true]);
  });

  it('shows the quantity for a purchased set, and no deal percentage', () => {
    const tree = view(ordered);
    expect(elementsOf(tree, 'input').filter((i) => i.props.type === 'radio')).toHaveLength(0);
    expect(textOf(tree)).not.toContain('Deal percentage');
    const quantity = inputById(tree, 'edit-quantity');
    expect(quantity?.props.value).toBe('2');
    expect(quantity?.props.maxLength).toBe(3);
  });

  it('reports what each field changes, as a patch', () => {
    const onChange = vi.fn();
    const tree = view(planned, { onChange });
    inputById(tree, 'edit-number')?.props.onChange?.({ target: { value: '10294' } });
    inputById(tree, 'edit-name')?.props.onChange?.({ target: { value: 'Falcon' } });
    inputById(tree, 'edit-theme')?.props.onChange?.({ target: { value: 'IDEAS' } });
    const [global, own] = elementsOf(tree, 'input').filter((i) => i.props.type === 'radio');
    own.props.onChange?.({ target: { value: '' } });
    global.props.onChange?.({ target: { value: '' } });
    expect(onChange.mock.calls.map((c) => c[0])).toEqual([
      { setNumber: '10294' },
      { name: 'Falcon' },
      { theme: 'IDEAS' },
      { dealOwn: true },
      { dealOwn: false },
    ]);
  });

  it('reports the typed quantity of a purchased set', () => {
    const onChange = vi.fn();
    inputById(view(ordered, { onChange }), 'edit-quantity')?.props.onChange?.({
      target: { value: '5' },
    });
    expect(onChange).toHaveBeenCalledWith({ quantity: '5' });
  });

  it('shows each error under its field, as an alert the field points at', () => {
    const tree = view(ordered, {
      draft: draftWith(ordered, { setNumber: '', name: ' ', quantity: '0' }),
      errors: {
        setNumber: 'Type the set number.',
        name: 'Give the set a name.',
        quantity: 'Quantity is a whole number from 1 to 99.',
      },
    });
    const alerts = elementsOf(tree, 'p').filter((p) => p.props.role === 'alert');
    expect(alerts.map((p) => textOf(p.props.children))).toEqual([
      'Type the set number.',
      'Give the set a name.',
      'Quantity is a whole number from 1 to 99.',
    ]);
    for (const [id, note] of [
      ['edit-number', 'edit-number-note'],
      ['edit-name', 'edit-name-error'],
      ['edit-quantity', 'edit-quantity-error'],
    ]) {
      const field = inputById(tree, id);
      expect(field?.props['aria-invalid']).toBe(true);
      expect(field?.props['aria-describedby']).toBe(note);
      expect(alerts.some((p) => p.props.id === note)).toBe(true);
    }
  });

  it('has no alert and no invalid mark while the form is fine', () => {
    const tree = view(planned);
    expect(elementsOf(tree, 'p').filter((p) => p.props.role === 'alert')).toHaveLength(0);
    expect(inputById(tree, 'edit-number')?.props['aria-invalid']).toBeUndefined();
  });

  it('says what saving a changed number will do, as a status, not an alert', () => {
    const same = view(planned, { draft: draftWith(planned, { setNumber: '75192-2' }) });
    const [note] = elementsOf(same, 'p').filter((p) => p.props.id === 'edit-number-note');
    expect(note.props.role).toBe('status');
    expect(textOf(note.props.children)).toContain('reads the set');

    const other = view(planned, { draft: draftWith(planned, { setNumber: '10294' }) });
    const [otherNote] = elementsOf(other, 'p').filter((p) => p.props.id === 'edit-number-note');
    expect(textOf(otherNote.props.children)).toContain('is a different set');
    expect(textOf(otherNote.props.children)).toContain('price history of 75192 stays');
  });

  it('says nothing about the number while it is as it was', () => {
    expect(
      elementsOf(view(planned), 'p').filter((p) => p.props.id === 'edit-number-note')
    ).toHaveLength(0);
  });

  it('cuts the number and the name at the stored lengths', () => {
    const html = renderToStaticMarkup(view(planned));
    expect(html).toMatch(/maxlength="20"/i);
    expect(html).toMatch(/maxlength="200"/i);
  });

  it('Cancel is a plain button that reports the cancel and sends nothing', () => {
    const onCancel = vi.fn();
    const onSubmit = vi.fn();
    const tree = view(planned, { onCancel, onSubmit });
    const cancel = elementsOf(tree, 'button').find((b) => textOf(b.props.children) === 'Cancel');
    expect(cancel?.props.type).toBe('button');
    cancel?.props.onClick?.();
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('Save is the form submit: it stops the page reload and reports the save', () => {
    const onSubmit = vi.fn();
    const tree = view(planned, { onSubmit });
    const save = elementsOf(tree, 'button').find((b) => textOf(b.props.children) === 'Save');
    expect(save?.props.type).toBe('submit');
    const [form] = elementsOf(tree, 'form');
    const preventDefault = vi.fn();
    form.props.onSubmit?.({ preventDefault });
    expect(preventDefault).toHaveBeenCalled();
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });
});
