import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import i18n from '../../i18n';
import ClaimPage from '../ClaimPage';
import { AuthContext } from '../../context/AuthContext';
import { claimService } from '../../services/api';

vi.mock('../../services/api', () => ({
  claimService: { validate: vi.fn(), consume: vi.fn() },
}));

const TOKEN_DATA = { userId: 'u1', nickName: 'Carlos', groupId: 'g1', groupName: 'Roommates' };

function renderPage(user = null) {
  return render(
    <AuthContext.Provider value={{ user, isLoading: false, refreshUser: vi.fn() }}>
      <MemoryRouter initialEntries={['/claim/tok-1']}>
        <Routes>
          <Route path="/claim/:token" element={<ClaimPage />} />
        </Routes>
      </MemoryRouter>
    </AuthContext.Provider>,
  );
}

function apiError(code) {
  return Object.assign(new Error(code), { code });
}

function submitForm({ nickName, email, password }) {
  fireEvent.change(document.getElementById('claim-nickname'), { target: { value: nickName } });
  fireEvent.change(document.getElementById('claim-email'), { target: { value: email } });
  fireEvent.change(document.getElementById('claim-password'), { target: { value: password } });
  fireEvent.submit(document.querySelector('form'));
}

const VALID = { nickName: 'carlos_p', email: 'carlos@example.com', password: 'secret123' };

describe('ClaimPage — context before credentials', () => {
  beforeEach(async () => {
    vi.resetAllMocks();
    await i18n.changeLanguage('en');
    claimService.validate.mockResolvedValue({ data: TOKEN_DATA });
  });

  it('names the group and explains the action above the first credential field', async () => {
    renderPage();

    const greeting = await screen.findByText('Carlos, you were added to Roommates');
    const explanation = screen.getByText(i18n.t('claim.explainAction'));
    const history = screen.getByText(i18n.t('claim.historyPreserved'));
    const firstField = screen.getByLabelText('Username');

    for (const context of [greeting, explanation, history]) {
      expect(context.compareDocumentPosition(firstField)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    }
  });
});

// With the `cimode` language every t() call renders its key, so any other
// readable text on the page is a hardcoded literal. The only allowances are
// the brand name and the pre-existing LanguageSwitcher <select>, which is not
// part of the claim page component.
const TRANSLATION_KEY = /^(auth|claim|common)(\.\w+)+$/;
const ALLOWED_LITERALS = ['ElianApp'];

function readableStrings(container) {
  const strings = [];
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    if (!walker.currentNode.parentElement.closest('select')) {
      strings.push(walker.currentNode.textContent);
    }
  }
  for (const element of container.querySelectorAll(':not(select)')) {
    for (const attribute of ['placeholder', 'aria-label', 'title', 'alt']) {
      if (element.hasAttribute(attribute)) strings.push(element.getAttribute(attribute));
    }
  }
  return strings.map((s) => s.trim()).filter(Boolean);
}

function hardcodedLiterals(container) {
  return readableStrings(container).filter(
    (s) => !TRANSLATION_KEY.test(s) && !ALLOWED_LITERALS.includes(s),
  );
}

describe('ClaimPage — no hardcoded literal', () => {
  beforeEach(async () => {
    vi.resetAllMocks();
    await i18n.changeLanguage('cimode');
    claimService.validate.mockResolvedValue({ data: TOKEN_DATA });
  });

  it('translates every string while the token is being validated', () => {
    claimService.validate.mockReturnValue(new Promise(() => {}));

    const { container } = renderPage();

    expect(readableStrings(container)).toEqual(['common.loading']);
  });

  it('translates every string on the dead-token screen', async () => {
    claimService.validate.mockRejectedValue(apiError('TOKEN_EXPIRED'));

    const { container } = renderPage();
    await screen.findByText('claim.errors.TOKEN_EXPIRED');

    expect(hardcodedLiterals(container)).toEqual([]);
  });

  it('translates every string on the form, including the session notice', async () => {
    const { container } = renderPage({ email: 'other@example.com' });
    await screen.findByText('claim.greeting');

    expect(readableStrings(container)).toContain('claim.sessionNotice');
    expect(hardcodedLiterals(container)).toEqual([]);
  });

  it('translates the client-side validation error', async () => {
    const { container } = renderPage();
    await screen.findByText('claim.greeting');

    submitForm({ ...VALID, password: '1' });

    expect(screen.getByRole('alert').textContent).toBe('claim.validation.passwordLength');
    expect(hardcodedLiterals(container)).toEqual([]);
  });

  it('translates the submitting state and the submit error', async () => {
    let rejectConsume;
    claimService.consume.mockReturnValue(
      new Promise((_, reject) => {
        rejectConsume = reject;
      }),
    );
    const { container } = renderPage();
    await screen.findByText('claim.greeting');

    submitForm(VALID);

    expect(readableStrings(container)).toContain('claim.submitting');
    expect(hardcodedLiterals(container)).toEqual([]);

    rejectConsume(apiError('EMAIL_EXISTS'));
    await screen.findByText('claim.errors.EMAIL_EXISTS');
    expect(hardcodedLiterals(container)).toEqual([]);
  });
});
