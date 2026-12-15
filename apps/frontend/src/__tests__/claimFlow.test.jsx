import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import i18n from '../i18n';
import App from '../App';
import { authService, claimService } from '../services/api';

// Only the network boundary and two unrelated screens are stubbed: routing,
// ProtectedRoute, AuthProvider and ClaimPage are the real ones.
vi.mock('../services/api', () => ({
  authService: { getMe: vi.fn(), login: vi.fn() },
  claimService: { validate: vi.fn(), consume: vi.fn() },
}));
vi.mock('../pages/GroupDetailPage', () => ({ default: () => <p>group detail stub</p> }));
vi.mock('../components/InstallPrompt', () => ({ default: () => null }));

const TOKEN_DATA = { userId: 'u1', nickName: 'Carlos', groupId: 'g1', groupName: 'Roommates' };

function fillAndSubmit() {
  fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'carlos_p' } });
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'carlos@example.com' } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'secret123' } });
  fireEvent.click(screen.getByRole('button', { name: 'Claim your account' }));
}

describe('public claim flow', () => {
  beforeEach(async () => {
    vi.resetAllMocks();
    await i18n.changeLanguage('en');
    window.history.pushState({}, '', '/claim/tok-1');
    claimService.validate.mockResolvedValue({ data: TOKEN_DATA });
  });

  it('renders the claim form for a visitor with no session, without going to /login', async () => {
    authService.getMe.mockRejectedValue(new Error('401'));

    render(<App />);

    expect(await screen.findByLabelText('Username')).not.toBeNull();
    expect(claimService.validate).toHaveBeenCalledWith('tok-1');
    expect(window.location.pathname).toBe('/claim/tok-1');
  });

  it('renders the claim form while the session check is still unresolved', async () => {
    authService.getMe.mockReturnValue(new Promise(() => {}));

    render(<App />);

    expect(await screen.findByLabelText('Username')).not.toBeNull();
    expect(window.location.pathname).toBe('/claim/tok-1');
  });

  // Regression for PR #26: without refreshing the session after the claim,
  // ProtectedRoute still sees no user and bounces the visitor to /login.
  it('lands on the group authenticated after a successful claim, with no login call', async () => {
    let hasSessionCookie = false;
    authService.getMe.mockImplementation(async () => {
      if (!hasSessionCookie) throw new Error('401');
      return { data: { id: 'u1', email: 'carlos@example.com' } };
    });
    claimService.consume.mockImplementation(async () => {
      hasSessionCookie = true;
    });

    render(<App />);
    await screen.findByLabelText('Username');
    fillAndSubmit();

    expect(await screen.findByText('group detail stub')).not.toBeNull();
    expect(window.location.pathname).toBe('/groups/g1');
    expect(claimService.consume).toHaveBeenCalledWith('tok-1', {
      email: 'carlos@example.com',
      password: 'secret123',
      nickName: 'carlos_p',
    });
    expect(authService.login).not.toHaveBeenCalled();
  });
});
