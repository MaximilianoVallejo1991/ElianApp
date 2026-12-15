import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import i18n from '../../i18n';
import ClaimLinkModal from '../ClaimLinkModal';
import { membershipService } from '../../services/api';

vi.mock('../../services/api', () => ({
  membershipService: { generateClaimLink: vi.fn() },
}));

const button = (name) => screen.getByRole('button', { name });

describe('ClaimLinkModal — invalidation is stated before a link is replaced', () => {
  beforeEach(async () => {
    vi.resetAllMocks();
    await i18n.changeLanguage('en');
    membershipService.generateClaimLink
      .mockResolvedValueOnce({ data: { url: 'https://app.test/claim/first' } })
      .mockResolvedValueOnce({ data: { url: 'https://app.test/claim/second' } });
  });

  function renderModal() {
    render(<ClaimLinkModal groupId="g1" userId="u1" memberName="Carlos" onClose={() => {}} />);
  }

  it('warns before the first request, since an older link may be outstanding', () => {
    renderModal();

    expect(screen.getByText(i18n.t('claimLinkModal.invalidateWarning'))).not.toBeNull();
    expect(membershipService.generateClaimLink).not.toHaveBeenCalled();
  });

  it('warns and waits for confirmation before sending the re-issue request', async () => {
    renderModal();
    fireEvent.click(button('Issue link'));
    await screen.findByText('https://app.test/claim/first');

    fireEvent.click(button('Issue new link'));

    expect(screen.getByText(i18n.t('claimLinkModal.reissueWarning'))).not.toBeNull();
    expect(membershipService.generateClaimLink).toHaveBeenCalledTimes(1);

    fireEvent.click(button('Confirm'));

    expect(await screen.findByText('https://app.test/claim/second')).not.toBeNull();
    expect(membershipService.generateClaimLink).toHaveBeenCalledTimes(2);
  });
});
