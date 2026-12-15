/* global process */
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import i18n from '../../i18n';
import ExpenseForm from '../ExpenseForm';
import { expenseService } from '../../services/api';

vi.mock('../../services/api', () => ({
  expenseService: { create: vi.fn(), update: vi.fn() },
}));

// UTC-3, so a UTC-midnight expense date falls on the previous local day.
process.env.TZ = 'America/Argentina/Buenos_Aires';

const members = ['Ana', 'Beto', 'Caro'].map((nickName, i) => ({
  userId: `u${i + 1}`,
  user: { nickName },
}));

const expense = (overrides) => ({
  id: 'e1',
  description: 'Dinner',
  amount: '100',
  category: 'FOOD',
  payerId: 'u2',
  splitType: 'EQUAL',
  date: '2026-12-11T00:00:00.000Z',
  participantIds: [],
  splits: [{ userId: 'u1' }, { userId: 'u3' }],
  ...overrides,
});

const percentageExpense = () =>
  expense({
    splitType: 'PERCENTAGE',
    splits: [
      { userId: 'u1', percentage: '70' },
      { userId: 'u3', percentage: '30' },
    ],
  });

function renderForm(initialData) {
  render(
    <ExpenseForm
      groupId="g1"
      members={members}
      currentUserId="u1"
      editMode
      initialData={initialData}
    />,
  );
}

const next = () => fireEvent.click(screen.getByRole('button', { name: 'Next' }));
const save = () => fireEvent.click(screen.getByRole('button', { name: i18n.t('common.save') }));
const checked = () => screen.getAllByRole('checkbox').map((box) => box.checked);
const percentages = () => screen.getAllByPlaceholderText('0').map((input) => input.value);
const payload = async () => {
  await waitFor(() => expect(expenseService.update).toHaveBeenCalled());
  return expenseService.update.mock.calls[0][2];
};

describe('ExpenseForm — edit mode shows what was saved', () => {
  beforeAll(() => {
    expect(new Date(2026, 11, 11).getTimezoneOffset()).toBe(180);
  });

  beforeEach(async () => {
    vi.resetAllMocks();
    await i18n.changeLanguage('en');
  });

  afterEach(cleanup);

  it('keeps the saved payer and calendar date', async () => {
    renderForm(expense());

    expect(screen.getByLabelText(i18n.t('expense.paidBy')).value).toBe('u2');
    expect(screen.getByLabelText(i18n.t('expense.date')).value).toBe('2026-12-11');

    next();
    save();
    expect(await payload()).toMatchObject({ payerId: 'u2', date: '2026-12-11T00:00:00.000Z' });
  });

  it('checks only the saved participants of an EQUAL expense', async () => {
    renderForm(expense());
    next();

    expect(checked()).toEqual([true, false, true]);
    save();
    expect((await payload()).participantIds).toEqual(['u1', 'u3']);
  });

  it('restores participants and percentages of a PERCENTAGE expense', async () => {
    renderForm(percentageExpense());
    next();

    expect(checked()).toEqual([true, false, true]);
    expect(percentages()).toEqual(['70', '30']);
    save();
    expect((await payload()).splits).toEqual([
      { userId: 'u1', percentage: 70 },
      { userId: 'u3', percentage: 30 },
    ]);
  });

  it('keeps the saved participants and shared costs of a COLLECTIVE expense', () => {
    renderForm(
      expense({ splitType: 'COLLECTIVE', participantIds: ['u1', 'u2'], sharedCosts: '15', splits: [] }),
    );
    next();

    expect(checked()).toEqual([true, true, false]);
    expect(screen.getByDisplayValue('15.00')).not.toBeNull();
  });

  it('clears percentages when the user changes participants', () => {
    renderForm(percentageExpense());
    next();

    fireEvent.click(screen.getAllByRole('checkbox')[1]);

    expect(percentages()).toEqual(['', '', '']);
  });

  it('selects everyone again when the user changes the split type', () => {
    renderForm(percentageExpense());

    fireEvent.change(screen.getByLabelText(i18n.t('expense.splitType')), {
      target: { value: 'EQUAL' },
    });
    next();

    expect(checked()).toEqual([true, true, true]);
  });
});

describe('ExpenseForm — payer who left the group', () => {
  const departed = (overrides) =>
    expense({ payerId: 'gone', payer: { id: 'gone', nickName: 'Dani' }, ...overrides });
  const label = () => i18n.t('expense.departedMember', { name: 'Dani' });
  const payerSelect = () => screen.getByLabelText(i18n.t('expense.paidBy'));

  beforeEach(async () => {
    vi.resetAllMocks();
    await i18n.changeLanguage('en');
  });

  afterEach(cleanup);

  it.each([
    ['en', 'Dani (no longer in the group)'],
    ['es', 'Dani (ya no está en el grupo)'],
  ])('shows the saved payer as a labelled option (%s)', async (lng, text) => {
    await i18n.changeLanguage(lng);
    renderForm(departed());

    expect(payerSelect().value).toBe('gone');
    expect(payerSelect().selectedOptions[0].textContent).toBe(text);
  });

  it('adds no extra option when the payer is still a member', () => {
    renderForm(expense());

    expect(payerSelect().options).toHaveLength(members.length);
  });

  it('keeps the departed payer on save', async () => {
    renderForm(departed());
    next();
    save();

    expect((await payload()).payerId).toBe('gone');
  });

  const confirmCollective = (overrides) => {
    renderForm(departed({ splitType: 'COLLECTIVE', participantIds: ['u1', 'gone'], ...overrides }));
    next();
    fireEvent.click(screen.getByRole('button', { name: i18n.t('expense.next') }));
  };

  it('names a departed payer on the COLLECTIVE confirm step', () => {
    confirmCollective();

    // As the payer and as a participant.
    expect(screen.getAllByText(label())).toHaveLength(2);
  });

  it.each([
    ['en', 'Former member'],
    ['es', 'Ex miembro'],
  ])('labels a departed person with no known name instead of showing the id (%s)', async (lng, text) => {
    await i18n.changeLanguage(lng);
    confirmCollective({ payer: undefined });

    expect(screen.getAllByText(text)).toHaveLength(2);
    expect(screen.queryByText(/gone/)).toBeNull();
  });
});

describe('ExpenseForm — empty date', () => {
  beforeEach(async () => {
    vi.resetAllMocks();
    await i18n.changeLanguage('en');
    // 22:30 on December 14 in UTC-3, already December 15 in UTC.
    vi.setSystemTime(new Date('2026-12-15T01:30:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
    cleanup();
  });

  const clearDate = () =>
    fireEvent.change(screen.getByLabelText(i18n.t('expense.date')), { target: { value: '' } });

  it.each(['EQUAL', 'COLLECTIVE'])('sends today as a calendar date on create (%s)', async (type) => {
    render(<ExpenseForm groupId="g1" members={members} currentUserId="u1" />);
    fireEvent.change(screen.getByLabelText(i18n.t('expense.description')), {
      target: { value: 'Taxi' },
    });
    fireEvent.change(screen.getByLabelText(i18n.t('expense.amount')), { target: { value: '50' } });
    fireEvent.change(screen.getByLabelText(i18n.t('expense.splitType')), {
      target: { value: type },
    });
    clearDate();
    next();
    if (type === 'COLLECTIVE') {
      fireEvent.click(screen.getByRole('button', { name: i18n.t('expense.next') }));
    }
    fireEvent.click(screen.getByRole('button', { name: i18n.t('group.addExpense') }));

    await waitFor(() => expect(expenseService.create).toHaveBeenCalled());
    expect(expenseService.create.mock.calls[0][1].date).toBe('2026-12-14T00:00:00.000Z');
  });

  it('sends today as a calendar date on edit', async () => {
    renderForm(expense());
    clearDate();
    next();
    save();

    expect((await payload()).date).toBe('2026-12-14T00:00:00.000Z');
  });
});

describe('ExpenseForm — participants who left the group', () => {
  const user = { id: 'gone', nickName: 'Dani' };
  const splits = [
    { userId: 'u1', percentage: '70', user: { nickName: 'Ana' } },
    { userId: 'gone', percentage: '30', user },
  ];
  const label = 'Dani (no longer in the group)';

  beforeEach(async () => {
    vi.resetAllMocks();
    await i18n.changeLanguage('en');
  });

  afterEach(cleanup);

  it('shows them checked and labelled, and keeps them on save (EQUAL)', async () => {
    renderForm(expense({ splits }));
    next();

    expect(screen.getByRole('checkbox', { name: label }).checked).toBe(true);
    expect(checked()).toEqual([true, false, false, true]);
    save();
    expect((await payload()).participantIds).toEqual(['u1', 'gone']);
  });

  it('keeps their percentage (PERCENTAGE)', async () => {
    renderForm(expense({ splitType: 'PERCENTAGE', splits }));
    next();

    expect(percentages()).toEqual(['70', '30']);
    save();
    expect((await payload()).splits).toEqual([
      { userId: 'u1', percentage: 70 },
      { userId: 'gone', percentage: 30 },
    ]);
  });

  it('keeps them on a COLLECTIVE expense and names them on the confirm step', () => {
    renderForm(
      expense({
        splitType: 'COLLECTIVE',
        participantIds: ['u1', 'gone'],
        splits: [],
        items: [{ userId: 'gone', user }],
      }),
    );
    next();
    expect(screen.getByRole('checkbox', { name: label }).checked).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: i18n.t('expense.next') }));
    expect(screen.getByText(label)).not.toBeNull();
  });

  it('can be unchecked and checked again', () => {
    renderForm(expense({ splits }));
    next();
    const box = () => screen.getByRole('checkbox', { name: label });

    fireEvent.click(box());
    expect(box().checked).toBe(false);
    fireEvent.click(box());
    expect(box().checked).toBe(true);
  });
});
