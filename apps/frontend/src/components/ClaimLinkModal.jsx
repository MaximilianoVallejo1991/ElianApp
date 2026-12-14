import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  LinkIcon,
  ClipboardDocumentIcon,
  ClipboardDocumentCheckIcon,
  XMarkIcon,
} from '@heroicons/react/24/outline';
import { membershipService } from '../services/api';
import { resolveErrorKey } from '../utils/errorKeys';

/**
 * ClaimLinkModal — owner-only modal that issues a one-time claim link for a
 * placeholder member. Mirrors InviteModal's layout, clipboard handler and
 * execCommand fallback, with three deliberate divergences forced by the
 * token being unrecoverable (see design.md ADR 1):
 *   - does NOT POST on mount; issuing requires an explicit button press
 *   - `copied` is sticky for the modal's lifetime (no reset timer)
 *   - re-issuing an already-displayed link requires an explicit two-button
 *     confirm, mirroring MemberManagementPanel's remove-confirm pattern
 *
 * Props:
 *   groupId    — the group ID
 *   userId     — the placeholder member's userId
 *   memberName — display name, used in the description copy
 *   onClose    — callback to close the modal
 */
export default function ClaimLinkModal({ groupId, userId, memberName, onClose }) {
  const { t } = useTranslation();
  const [linkUrl, setLinkUrl] = useState('');
  const [issuing, setIssuing] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [confirmingReissue, setConfirmingReissue] = useState(false);

  const hasIssued = Boolean(linkUrl);

  async function issueLink() {
    setIssuing(true);
    setError('');
    try {
      const response = await membershipService.generateClaimLink(groupId, userId);
      setLinkUrl(response.data.url);
      setCopied(false);
      setConfirmingReissue(false);
    } catch (err) {
      setError(t(resolveErrorKey(err.code, 'claimLink')));
    } finally {
      setIssuing(false);
    }
  }

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(linkUrl);
      setCopied(true);
    } catch {
      // Fallback for browsers without clipboard API
      const textarea = document.createElement('textarea');
      textarea.value = linkUrl;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
      setCopied(true);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={t('claimLinkModal.title')}
    >
      <div className="w-full max-w-md rounded-2xl border border-border bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border px-6 py-4">
          <div className="flex items-center gap-2">
            <LinkIcon className="h-5 w-5 text-primary" aria-hidden="true" />
            <h2 className="font-heading text-lg font-bold text-primary">
              {t('claimLinkModal.title')}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="cursor-pointer rounded-lg p-1.5 text-text-muted transition-colors duration-200 hover:bg-secondary/10 hover:text-text focus:outline-none focus:ring-2 focus:ring-secondary/30"
            aria-label={t('common.close')}
          >
            <XMarkIcon className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="px-6 py-5">
          {error && (
            <div
              className="mb-4 rounded-lg border border-error/30 bg-error/5 px-4 py-3 text-sm text-error"
              role="alert"
            >
              {error}
            </div>
          )}

          {!hasIssued ? (
            <>
              <p className="mb-4 text-sm text-text-muted">
                {t('claimLinkModal.description', { name: memberName })}
              </p>
              <p className="mb-4 rounded-lg border border-secondary/30 bg-secondary/5 px-4 py-3 text-sm text-text">
                {t('claimLinkModal.invalidateWarning')}
              </p>
              <button
                type="button"
                onClick={issueLink}
                disabled={issuing}
                className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 font-heading text-sm font-semibold text-white transition-all duration-200 hover:bg-primary/90 focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-2 disabled:opacity-60"
              >
                {issuing ? t('claimLinkModal.issuing') : t('claimLinkModal.issue')}
              </button>
            </>
          ) : (
            <>
              {/* Claim URL display */}
              <div className="flex items-center gap-2 rounded-lg border border-border bg-secondary/5 p-3">
                <LinkIcon className="h-4 w-4 flex-shrink-0 text-text-muted" aria-hidden="true" />
                <span className="min-w-0 flex-1 break-all text-sm font-medium text-text">
                  {linkUrl}
                </span>
              </div>

              {/* Copy button — sticky confirmation, no reset */}
              <button
                type="button"
                onClick={handleCopy}
                className="mt-4 flex w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 font-heading text-sm font-semibold text-white transition-all duration-200 hover:bg-primary/90 focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-2"
              >
                {copied ? (
                  <>
                    <ClipboardDocumentCheckIcon className="h-5 w-5" aria-hidden="true" />
                    {t('claimLinkModal.copied')}
                  </>
                ) : (
                  <>
                    <ClipboardDocumentIcon className="h-5 w-5" aria-hidden="true" />
                    {t('claimLinkModal.copyLink')}
                  </>
                )}
              </button>

              {/* Re-issue — gated behind an explicit two-button confirm */}
              {confirmingReissue ? (
                <div className="mt-4 rounded-lg border border-error/30 bg-error/5 px-4 py-3">
                  <p className="mb-3 text-sm text-text">
                    {t('claimLinkModal.reissueWarning')}
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={issueLink}
                      disabled={issuing}
                      className="cursor-pointer rounded-lg bg-error px-3 py-1.5 text-xs font-semibold text-white transition-colors duration-200 hover:bg-error/90 disabled:opacity-60"
                    >
                      {issuing ? t('claimLinkModal.issuing') : t('common.confirm')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmingReissue(false)}
                      className="cursor-pointer rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-text-muted transition-colors duration-200 hover:bg-border/30"
                    >
                      {t('common.cancel')}
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmingReissue(true)}
                  className="mt-3 w-full cursor-pointer text-center text-xs font-medium text-text-muted underline transition-colors duration-200 hover:text-text"
                >
                  {t('claimLinkModal.reissue')}
                </button>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="border-t border-border px-6 py-3">
          <button
            type="button"
            onClick={onClose}
            className="w-full cursor-pointer rounded-lg border border-border px-4 py-2 text-sm font-medium text-text-muted transition-colors duration-200 hover:bg-secondary/5 hover:text-text focus:outline-none focus:ring-2 focus:ring-secondary/30"
          >
            {t('common.close')}
          </button>
        </div>
      </div>
    </div>
  );
}
