import { render, screen } from '@testing-library/react';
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
