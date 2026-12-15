import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import i18n from '../../i18n';
import MemberManagementPanel from '../MemberManagementPanel';

vi.mock('../../services/api', () => ({ membershipService: {} }));

const MEMBERS = [
  { userId: 'owner', user: { nickName: 'Ana', email: 'ana@example.com' } },
  { userId: 'u1', user: { nickName: 'Carlos', email: null } },
];

function renderPanel(currentUserId) {
  return render(
    <MemberManagementPanel
      groupId="g1"
      members={MEMBERS}
      ownerId="owner"
      currentUserId={currentUserId}
    />,
  );
}

const createButton = () => screen.queryByRole('button', { name: 'Add placeholder member' });

describe('MemberManagementPanel — create-placeholder entry point', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en');
  });

  it('is rendered for the group owner', () => {
    renderPanel('owner');

    expect(createButton()).not.toBeNull();
    expect(screen.queryByRole('textbox')).not.toBeNull();
  });

  it('is not rendered for a non-owner member', () => {
    renderPanel('u2');

    expect(screen.getByText(i18n.t('member.onlyOwnerCanManage'))).not.toBeNull();
    expect(createButton()).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
  });
});

describe('MemberManagementPanel — removing a member with debts', () => {
  it.each([
    ['en', 'This member cannot be removed while they have debts or pending payments.'],
    ['es', 'No se puede eliminar a este miembro mientras tenga deudas o pagos pendientes.'],
  ])('shows the owner why (%s)', async (lng, text) => {
    cleanup();
    await i18n.changeLanguage(lng);
    const onRemoveMember = vi
      .fn()
      .mockRejectedValue(Object.assign(new Error('raw'), { code: 'CANNOT_REMOVE_WITH_DEBTS' }));
    render(
      <MemberManagementPanel
        groupId="g1"
        members={MEMBERS}
        ownerId="owner"
        currentUserId="owner"
        onRemoveMember={onRemoveMember}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: `${i18n.t('member.remove')} Carlos` }));
    fireEvent.click(screen.getByRole('button', { name: i18n.t('common.confirm') }));

    expect((await screen.findByRole('alert')).textContent).toBe(text);
  });
});

describe('MemberManagementPanel — removing a participant of a pending collective expense', () => {
  it.each([
    ['en', 'This member is part of a pending collective expense. Complete or delete it first.'],
    ['es', 'Este miembro participa en un gasto colectivo pendiente. Primero hay que completarlo o eliminarlo.'],
  ])('tells the owner what to do (%s)', async (lng, text) => {
    cleanup();
    await i18n.changeLanguage(lng);
    const onRemoveMember = vi
      .fn()
      .mockRejectedValue(Object.assign(new Error('raw'), { code: 'PENDING_COLLECTIVE_EXPENSE' }));
    render(
      <MemberManagementPanel
        groupId="g1"
        members={MEMBERS}
        ownerId="owner"
        currentUserId="owner"
        onRemoveMember={onRemoveMember}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: `${i18n.t('member.remove')} Carlos` }));
    fireEvent.click(screen.getByRole('button', { name: i18n.t('common.confirm') }));

    expect((await screen.findByRole('alert')).textContent).toBe(text);
  });
});
