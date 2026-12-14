import { useState, useEffect } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { EnvelopeIcon, UserIcon, LockClosedIcon } from '@heroicons/react/24/outline';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../hooks/useAuth';
import { claimService } from '../services/api';
import { resolveErrorKey } from '../utils/errorKeys';
import { validateClaimForm } from '../utils/placeholderMembers';
import LanguageSwitcher from '../components/LanguageSwitcher';

/**
 * ClaimPage — public `/claim/:token` screen. A stranger with no session
 * lands here from a link sent outside the app; it must work with
 * `user === null` and `isLoading` unresolved, and must never redirect to
 * `/login` (design.md §6-7). Registered outside ProtectedRoute in App.jsx.
 */
export default function ClaimPage() {
  const { token } = useParams();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const { user, isLoading, refreshUser } = useAuth();

  // Token validation state — drives the spinner / terminal-error / form split.
  const [status, setStatus] = useState('loading'); // 'loading' | 'error' | 'ready'
  const [tokenData, setTokenData] = useState(null); // { userId, nickName, groupId, groupName }
  const [tokenErrorCode, setTokenErrorCode] = useState(null);

  // Form state — nickName intentionally starts empty (see design deviation note).
  const [nickName, setNickName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fieldError, setFieldError] = useState(null); // { field, key } | null
  const [submitErrorCode, setSubmitErrorCode] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let cancelled = false;

    async function validate() {
      try {
        const response = await claimService.validate(token);
        if (cancelled) return;
        setTokenData(response.data);
        setStatus('ready');
      } catch (err) {
        if (cancelled) return;
        setTokenErrorCode(err.code);
        setStatus('error');
      }
    }

    validate();
    return () => {
      cancelled = true;
    };
  }, [token]);

  async function handleSubmit(e) {
    e.preventDefault();
    setSubmitErrorCode(null);

    const invalid = validateClaimForm({ nickName, email, password });
    setFieldError(invalid);
    if (invalid) return;

    setSubmitting(true);
    try {
      await claimService.consume(token, { email, password, nickName });
      // The claim sets the session cookie; load it so ProtectedRoute sees the user.
      await refreshUser();
      navigate(`/groups/${tokenData.groupId}`, { replace: true });
    } catch (err) {
      setSubmitErrorCode(err.code);
    } finally {
      setSubmitting(false);
    }
  }

  if (status === 'loading') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <div
          className="h-12 w-12 animate-spin rounded-full border-2 border-primary border-t-transparent"
          role="status"
          aria-label={t('common.loading')}
        />
      </div>
    );
  }

  if (status === 'error') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background px-4">
        <div className="w-full max-w-md space-y-6 text-center">
          {/* Language switcher — a dead token is still a page the visitor must be
              able to read. Without this, someone whose browser resolved the wrong
              locale has no way to understand why their link failed. */}
          <div className="flex justify-end">
            <LanguageSwitcher />
          </div>

          {/* Wordmark — without it a bare error box reads as a broken site rather
              than as ElianApp telling them the link expired. */}
          <h1 className="font-heading text-[clamp(2rem,6vw,3rem)] font-black leading-none tracking-[-0.05em] text-primary">
            ElianApp
          </h1>

          <div
            className="rounded-lg border border-error/30 bg-error/5 px-4 py-3 text-sm text-error"
            role="alert"
          >
            {t(resolveErrorKey(tokenErrorCode, 'claim'))}
          </div>
          <p className="text-sm text-text-muted">
            {t('auth.haveAccount')}{' '}
            <Link
              to="/login"
              className="font-semibold text-secondary underline-offset-2 transition-colors duration-200 hover:text-secondary/80 hover:underline"
            >
              {t('auth.signIn')}
            </Link>
          </p>
        </div>
      </div>
    );
  }

  const displayError = fieldError ? t(fieldError.key) : submitErrorCode ? t(resolveErrorKey(submitErrorCode, 'claim')) : null;

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="w-full max-w-md space-y-8">
        {/* Language switcher */}
        <div className="flex justify-end">
          <LanguageSwitcher />
        </div>

        {/* Wordmark */}
        <div className="text-center">
          <h1 className="font-heading text-[clamp(2.5rem,8vw,4.5rem)] font-black leading-none tracking-[-0.05em] text-primary">
            ElianApp
          </h1>
        </div>

        {/* Greeting */}
        <div className="text-center">
          <p className="text-lg font-semibold text-text">
            {t('claim.greeting', { nickName: tokenData.nickName, groupName: tokenData.groupName })}
          </p>
        </div>

        {/* What claiming does + history preserved */}
        <div className="space-y-2 text-center text-sm text-text-muted">
          <p>{t('claim.explainAction')}</p>
          <p>{t('claim.historyPreserved')}</p>
        </div>

        {/* Existing session notice */}
        {!isLoading && user && (
          <div
            className="rounded-lg border border-secondary/30 bg-secondary/5 px-4 py-3 text-center text-sm text-text"
            role="alert"
          >
            {t('claim.sessionNotice', { email: user.email })}
          </div>
        )}

        {/* Form */}
        <form onSubmit={handleSubmit} className="space-y-5" noValidate>
          {displayError && (
            <div
              className="rounded-lg border border-error/30 bg-error/5 px-4 py-3 text-sm text-error"
              role="alert"
            >
              {displayError}
            </div>
          )}

          {/* Username (nickName) */}
          <div>
            <label htmlFor="claim-nickname" className="mb-1.5 block text-sm font-semibold text-text">
              {t('claim.fields.nickNameLabel')}
            </label>
            <div className="relative">
              <UserIcon
                className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-text-muted"
                aria-hidden="true"
              />
              <input
                id="claim-nickname"
                type="text"
                autoComplete="username"
                required
                value={nickName}
                onChange={(e) => setNickName(e.target.value)}
                placeholder={t('claim.fields.nickNamePlaceholder')}
                className="w-full rounded-lg border border-border bg-white py-3 pl-10 pr-4 text-text transition-colors duration-200 placeholder:text-text-muted/50 focus:border-secondary focus:outline-none focus:ring-2 focus:ring-secondary/20"
              />
            </div>
          </div>

          {/* Email */}
          <div>
            <label htmlFor="claim-email" className="mb-1.5 block text-sm font-semibold text-text">
              {t('claim.fields.emailLabel')}
            </label>
            <div className="relative">
              <EnvelopeIcon
                className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-text-muted"
                aria-hidden="true"
              />
              <input
                id="claim-email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={t('claim.fields.emailPlaceholder')}
                className="w-full rounded-lg border border-border bg-white py-3 pl-10 pr-4 text-text transition-colors duration-200 placeholder:text-text-muted/50 focus:border-secondary focus:outline-none focus:ring-2 focus:ring-secondary/20"
              />
            </div>
          </div>

          {/* Password */}
          <div>
            <label htmlFor="claim-password" className="mb-1.5 block text-sm font-semibold text-text">
              {t('claim.fields.passwordLabel')}
            </label>
            <div className="relative">
              <LockClosedIcon
                className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-text-muted"
                aria-hidden="true"
              />
              <input
                id="claim-password"
                type="password"
                autoComplete="new-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={t('claim.fields.passwordPlaceholder')}
                className="w-full rounded-lg border border-border bg-white py-3 pl-10 pr-4 text-text transition-colors duration-200 placeholder:text-text-muted/50 focus:border-secondary focus:outline-none focus:ring-2 focus:ring-secondary/20"
              />
            </div>
          </div>

          {/* Submit */}
          <button
            type="submit"
            disabled={submitting}
            className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-primary py-3 font-heading text-sm font-semibold text-white transition-all duration-200 hover:bg-primary/90 focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting ? (
              <>
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" />
                {t('claim.submitting')}
              </>
            ) : (
              t('claim.submit')
            )}
          </button>
        </form>

        {/* Sign-in escape hatch — visible before EMAIL_EXISTS can happen */}
        <p className="text-center text-sm text-text-muted">
          {t('auth.haveAccount')}{' '}
          <Link
            to="/login"
            className="font-semibold text-secondary underline-offset-2 transition-colors duration-200 hover:text-secondary/80 hover:underline"
          >
            {t('auth.signIn')}
          </Link>
        </p>
      </div>
    </div>
  );
}
