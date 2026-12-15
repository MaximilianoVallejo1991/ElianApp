/* global process */
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi, afterEach } from 'vitest';
import i18n from '../../i18n';
import GroupDetailPage from '../GroupDetailPage';
import { membershipService } from '../../services/api';

vi.mock('../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }));
vi.mock('../../services/api', () => {
  const page = (data) => vi.fn().mockResolvedValue({ data: { data, hasMore: false } });
  const expense = {
    id: 'e1',
    description: 'Dinner',
    amount: '100',
    category: 'FOOD',
    payerId: 'u1',
    splitType: 'EQUAL',
    date: '2026-12-11T00:00:00.000Z',
    createdAt: '2026-12-14T12:00:00.000Z',
    splits: [],
  };
  // Pending collective expense: 'gone' reported no item and did not pay.
  const collective = {
    ...expense,
    id: 'e2',
    description: 'Trip',
    splitType: 'COLLECTIVE',
    status: 'PENDING',
    participantIds: ['u1', 'gone'],
    items: [],
    createdAt: '2026-12-13T12:00:00.000Z',
    date: '2026-12-09T00:00:00.000Z',
  };
  // The only place on the page that still carries their name.
  const payment = {
    id: 'p1',
    fromUserId: 'u1',
    toUserId: 'gone',
    amount: '5',
    status: 'ACCEPTED',
    paidAt: '2026-12-01T12:00:00.000Z',
    fromUser: { id: 'u1', nickName: 'Ana' },
    toUser: { id: 'gone', nickName: 'Dani' },
  };
  return {
    groupService: {
      getById: vi.fn().mockResolvedValue({
        data: {
          id: 'g1',
          name: 'Trip',
          balanceMode: 'DYNAMIC',
          members: [{ userId: 'u1', user: { id: 'u1', nickName: 'Ana' } }],
        },
      }),
    },
    balanceService: { getBalances: vi.fn().mockResolvedValue({ data: [] }) },
    expenseService: { getAll: page([expense, collective]) },
    paymentService: { getAll: page([payment]) },
    membershipService: { leave: vi.fn() },
    closureService: {},
    periodService: {},
  };
});

// UTC-3, so a UTC-midnight expense date falls on the previous local day.
process.env.TZ = 'America/Argentina/Buenos_Aires';

describe('GroupDetailPage — expense date', () => {
  it('shows the calendar date that was picked, not the local instant', async () => {
    expect(new Date(2026, 11, 11).getTimezoneOffset()).toBe(180);
    await i18n.changeLanguage('en');

    render(
      <MemoryRouter>
        <GroupDetailPage />
      </MemoryRouter>,
    );

    expect(await screen.findByText(/^Dec 11/)).not.toBeNull();
  });
});

describe('GroupDetailPage — editing with a participant who left', () => {
  afterEach(cleanup);

  it('names them from data the page already has', async () => {
    cleanup();
    await i18n.changeLanguage('en');
    render(
      <MemoryRouter>
        <GroupDetailPage />
      </MemoryRouter>,
    );

    fireEvent.click((await screen.findAllByRole('button', { name: 'Edit expense' }))[1]);
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));

    expect(screen.getByRole('checkbox', { name: 'Dani (no longer in the group)' }).checked).toBe(true);
  });
});

describe('GroupDetailPage — leaving with a pending collective expense', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it.each([
    ['en', 'You are part of a pending collective expense. It must be completed or deleted before you can leave.'],
    ['es', 'Participás en un gasto colectivo pendiente. Hay que completarlo o eliminarlo antes de que puedas salir.'],
  ])('tells the person leaving what to do (%s)', async (lng, text) => {
    cleanup();
    await i18n.changeLanguage(lng);
    const alert = vi.fn();
    vi.stubGlobal('alert', alert);
    membershipService.leave.mockRejectedValue(
      Object.assign(new Error('raw'), { code: 'PENDING_COLLECTIVE_EXPENSE' }),
    );
    render(
      <MemoryRouter>
        <GroupDetailPage />
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByRole('button', { name: i18n.t('group.leaveGroup') }));
    fireEvent.click(screen.getAllByRole('button', { name: i18n.t('member.leave') }).at(-1));

    await vi.waitFor(() => expect(alert).toHaveBeenCalledWith(text));
  });
});
