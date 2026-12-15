import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  XMarkIcon,
  UserIcon,
  TrashIcon,
  PencilIcon,
  LinkIcon,
  CheckIcon,
} from '@heroicons/react/24/outline';
import { resolveErrorKey } from '../utils/errorKeys';
import { isPlaceholderMember } from '../utils/placeholderMembers';
import ClaimLinkModal from './ClaimLinkModal';

/**
 * MemberManagementPanel — settings panel for group owner to manage members.
 * Shows per-member details with a per-member "Remove" and "Freeze/Unfreeze" action.
 * Placeholder members (no email yet) additionally get a "Rename" action and a
 * "Generate claim link" action, both unavailable once the placeholder is claimed.
 * Only the group owner can see or use this panel.
 *
 * Props:
 *   groupId              — the group ID (needed by ClaimLinkModal)
 *   members              — array of group members (each with userId + user object + isFrozen)
 *   ownerId               — the group owner's userId
 *   currentUserId         — the authenticated user's ID
 *   onRemoveMember        — callback(userId) when remove is confirmed
 *   onFreezeMember        — callback(userId) when freeze is triggered
 *   onUnfreezeMember      — callback(userId) when unfreeze is triggered
 *   onAddPlaceholder      — callback(nickName) when the create-placeholder form is submitted
 *   onRenamePlaceholder   — callback(userId, nickName) when a placeholder rename is submitted
 *   onClose               — callback to close panel
 */
export default function MemberManagementPanel({
  groupId,
  members,
  ownerId,
  currentUserId,
  onRemoveMember,
  onFreezeMember,
  onUnfreezeMember,
  onAddPlaceholder,
  onRenamePlaceholder,
  onClose,
}) {
  const { t } = useTranslation();
  const [confirmRemoveFor, setConfirmRemoveFor] = useState(null);
  const [removingId, setRemovingId] = useState(null);
  const [freezingId, setFreezingId] = useState(null);
  const [error, setError] = useState('');

  const [newPlaceholderName, setNewPlaceholderName] = useState('');
  const [addingPlaceholder, setAddingPlaceholder] = useState(false);
  const [renamingFor, setRenamingFor] = useState(null);
  const [renameValue, setRenameValue] = useState('');
  const [renamingPlaceholder, setRenamingPlaceholder] = useState(false);
  const [claimLinkFor, setClaimLinkFor] = useState(null);

  const isOwner = currentUserId === ownerId;

  const handleRemoveConfirm = async (userId) => {
    setRemovingId(userId);
    setError('');
    try {
      await onRemoveMember(userId);
      setConfirmRemoveFor(null);
    } catch (err) {
      const key = resolveErrorKey(err.code, 'memberRemove');
      setError(
        key === 'common.errorUnknown' ? err.message || t('member.failedRemove') : t(key),
      );
    } finally {
      setRemovingId(null);
    }
  };

  const handleFreezeToggle = async (userId, isFrozen) => {
    setFreezingId(userId);
    setError('');
    try {
      if (isFrozen) {
        await onUnfreezeMember(userId);
      } else {
        await onFreezeMember(userId);
      }
    } catch (err) {
      setError(err.message || t('member.failedFreeze'));
    } finally {
      setFreezingId(null);
    }
  };

  const handleAddPlaceholder = async (e) => {
    e.preventDefault();
    const name = newPlaceholderName.trim();
    if (!name) return;
    setAddingPlaceholder(true);
    setError('');
    try {
      await onAddPlaceholder(name);
      setNewPlaceholderName('');
    } catch (err) {
      setError(t(resolveErrorKey(err.code, 'placeholderCreate')));
    } finally {
      setAddingPlaceholder(false);
    }
  };

  const handleRenameStart = (member) => {
    setRenamingFor(member.userId);
    setRenameValue(memberName(member));
    setError('');
  };

  const handleRenameSubmit = async (userId) => {
    const name = renameValue.trim();
    if (!name) return;
    setRenamingPlaceholder(true);
    setError('');
    try {
      await onRenamePlaceholder(userId, name);
      setRenamingFor(null);
    } catch (err) {
      setError(t(resolveErrorKey(err.code, 'placeholderRename')));
    } finally {
      setRenamingPlaceholder(false);
    }
  };

  const formatDate = (dateStr) => {
    if (!dateStr) return '';
    return new Date(dateStr).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  };

  const memberName = (member) =>
    member.user?.nickName || member.user?.email || '';

  const claimLinkMember = members.find((m) => m.userId === claimLinkFor);

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-primary/40 p-4 backdrop-blur-sm"
        role="dialog"
        aria-modal="true"
        aria-label={t('member.management')}
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose?.();
        }}
      >
        <div className="w-full max-w-md rounded-2xl border border-border bg-white shadow-2xl">
          {/* Header */}
          <div className="flex items-center justify-between border-b border-border px-6 py-4">
            <h2 className="font-heading text-lg font-bold text-primary">
              {t('member.management')}
            </h2>
            <button
              type="button"
              onClick={onClose}
              className="cursor-pointer rounded-lg p-1.5 text-text-muted transition-colors duration-200 hover:bg-border/50 hover:text-text focus:outline-none focus:ring-2 focus:ring-secondary/30"
              aria-label={t('common.close')}
            >
              <XMarkIcon className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>

          {/* Body */}
          <div className="px-6 py-5">
            {!isOwner ? (
              <p className="text-sm text-text-muted">
                {t('member.onlyOwnerCanManage')}
              </p>
            ) : (
              <>
                {error && (
                  <div
                    className="mb-4 rounded-lg border border-error/30 bg-error/5 px-4 py-3 text-sm text-error"
                    role="alert"
                  >
                    {error}
                  </div>
                )}

                <p className="mb-4 text-xs text-text-muted">
                  {t('member.memberCount', { count: members.length })}
                  . {t('member.removeDescription')}
                </p>

                {/* Create placeholder member */}
                <p className="mb-2 text-xs text-text-muted">
                  {t('member.addPlaceholderDescription')}
                </p>
                <form
                  onSubmit={handleAddPlaceholder}
                  className="mb-4 flex flex-col gap-2 rounded-lg border border-border bg-background p-3 sm:flex-row sm:items-center"
                >
                  <label htmlFor="placeholder-name" className="sr-only">
                    {t('member.addPlaceholderPlaceholder')}
                  </label>
                  <input
                    id="placeholder-name"
                    type="text"
                    value={newPlaceholderName}
                    onChange={(e) => setNewPlaceholderName(e.target.value)}
                    placeholder={t('member.addPlaceholderPlaceholder')}
                    className="w-full flex-1 rounded-lg border border-border px-3 py-2 text-sm text-text focus:outline-none focus:ring-2 focus:ring-secondary/30"
                  />
                  <button
                    type="submit"
                    disabled={addingPlaceholder || !newPlaceholderName.trim()}
                    className="cursor-pointer rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white transition-colors duration-200 hover:bg-primary/90 disabled:opacity-60"
                  >
                    {addingPlaceholder
                      ? t('member.addingPlaceholder')
                      : t('member.addPlaceholder')}
                  </button>
                </form>

                <ul className="space-y-2">
                  {members.map((member) => {
                    const isMemberOwner = member.userId === ownerId;
                    const isRemoving = removingId === member.userId;
                    const isConfirming = confirmRemoveFor === member.userId;
                    const isRenaming = renamingFor === member.userId;
                    const isPlaceholder = isPlaceholderMember(member);
                    const name = memberName(member);

                    return (
                      <li
                        key={member.userId}
                        className="flex items-center justify-between rounded-lg border border-border bg-background px-4 py-3"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full bg-primary/5">
                            <UserIcon className="h-4 w-4 text-primary" aria-hidden="true" />
                          </div>
                          <div className="min-w-0">
                            {isRenaming ? (
                              <form
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  handleRenameSubmit(member.userId);
                                }}
                                className="flex items-center gap-1"
                              >
                                <input
                                  type="text"
                                  value={renameValue}
                                  onChange={(e) => setRenameValue(e.target.value)}
                                  autoFocus
                                  className="min-w-0 flex-1 rounded-lg border border-border px-2 py-1 text-sm text-text focus:outline-none focus:ring-2 focus:ring-secondary/30"
                                />
                                <button
                                  type="submit"
                                  disabled={renamingPlaceholder || !renameValue.trim()}
                                  className="cursor-pointer rounded-lg p-1 text-cta transition-colors duration-200 hover:bg-cta/10 disabled:opacity-60"
                                  aria-label={t('common.save')}
                                >
                                  <CheckIcon className="h-4 w-4" aria-hidden="true" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setRenamingFor(null)}
                                  disabled={renamingPlaceholder}
                                  className="cursor-pointer rounded-lg p-1 text-text-muted transition-colors duration-200 hover:bg-border/30"
                                  aria-label={t('common.cancel')}
                                >
                                  <XMarkIcon className="h-4 w-4" aria-hidden="true" />
                                </button>
                              </form>
                            ) : (
                              <p className="truncate text-sm font-semibold text-text">
                                {name || '—'}
                                {isMemberOwner && (
                                  <span className="ml-2 inline-block rounded-full bg-cta/10 px-2 py-0.5 font-heading text-[10px] font-semibold uppercase tracking-wider text-cta">
                                    {t('member.owner')}
                                  </span>
                                )}
                                {member.isFrozen && (
                                  <span className="ml-2 inline-block rounded-full bg-blue-100 px-2 py-0.5 font-heading text-[10px] font-semibold uppercase tracking-wider text-blue-600">
                                    {t('member.frozen')}
                                  </span>
                                )}
                                {isPlaceholder && (
                                  <span className="ml-2 inline-block rounded-full bg-secondary/10 px-2 py-0.5 font-heading text-[10px] font-semibold uppercase tracking-wider text-secondary">
                                    {t('member.placeholder')}
                                  </span>
                                )}
                              </p>
                            )}
                            {member.user?.email ? (
                              <p className="truncate text-xs text-text-muted">
                                {member.user.email}
                              </p>
                            ) : isPlaceholder ? (
                              <p className="truncate text-xs text-text-muted">
                                {t('member.placeholderHint')}
                              </p>
                            ) : null}
                            {member.joinedAt && (
                              <p className="text-xs text-text-muted">
                                {t('member.joined')} {formatDate(member.joinedAt)}
                              </p>
                            )}
                          </div>
                        </div>

                        {/* Remove, Freeze, Rename and Claim-link actions — owner only, cannot act on self or other owner */}
                        {!isMemberOwner && (
                          <div className="flex-shrink-0 ml-3 flex items-center gap-1">
                            {isPlaceholder && !isRenaming && !isConfirming && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleRenameStart(member)}
                                  className="cursor-pointer rounded-lg p-1.5 text-text-muted transition-colors duration-200 hover:bg-secondary/10 hover:text-secondary focus:outline-none focus:ring-2 focus:ring-secondary/30"
                                  aria-label={t('member.rename') + ' ' + name}
                                  title={t('member.renameTitle')}
                                >
                                  <PencilIcon className="h-4 w-4" aria-hidden="true" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setClaimLinkFor(member.userId)}
                                  className="cursor-pointer rounded-lg p-1.5 text-text-muted transition-colors duration-200 hover:bg-cta/10 hover:text-cta focus:outline-none focus:ring-2 focus:ring-cta/30"
                                  aria-label={t('member.generateClaimLink') + ' ' + name}
                                  title={t('member.generateClaimLinkTitle')}
                                >
                                  <LinkIcon className="h-4 w-4" aria-hidden="true" />
                                </button>
                              </>
                            )}

                            {/* Freeze/Unfreeze button */}
                            <button
                              type="button"
                              onClick={() => handleFreezeToggle(member.userId, member.isFrozen)}
                              disabled={freezingId === member.userId}
                              className={`cursor-pointer rounded-lg p-1.5 transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-blue-500/30 ${
                                member.isFrozen
                                  ? 'bg-blue-100 text-blue-600 hover:bg-blue-200'
                                  : 'text-text-muted hover:bg-blue-50 hover:text-blue-500'
                              }`}
                              aria-label={member.isFrozen
                                ? t('member.unfreeze') + ' ' + name
                                : t('member.freeze') + ' ' + name}
                              title={member.isFrozen ? t('member.unfreezeTitle') : t('member.freezeTitle')}
                            >
                              <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                <path d="M12 2v20M2 12h20M4.93 4.93l14.14 14.14M19.07 4.93L4.93 19.07" />
                                <circle cx="12" cy="12" r="3" fill="currentColor" stroke="none" />
                              </svg>
                            </button>

                            {isConfirming ? (
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => handleRemoveConfirm(member.userId)}
                                  disabled={isRemoving}
                                  className="cursor-pointer rounded-lg bg-error px-3 py-1.5 text-xs font-semibold text-white transition-colors duration-200 hover:bg-error/90 disabled:opacity-60"
                                >
                                  {isRemoving ? t('member.removing') : t('common.confirm')}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmRemoveFor(null)}
                                  className="cursor-pointer rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-text-muted transition-colors duration-200 hover:bg-border/30"
                                >
                                  {t('common.cancel')}
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmRemoveFor(member.userId)}
                                className="cursor-pointer rounded-lg p-1.5 text-text-muted transition-colors duration-200 hover:bg-error/10 hover:text-error focus:outline-none focus:ring-2 focus:ring-error/30"
                                aria-label={t('member.remove') + ' ' + name}
                              >
                                <TrashIcon className="h-4 w-4" aria-hidden="true" />
                              </button>
                            )}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
          </div>

          {/* Footer */}
          <div className="flex justify-end border-t border-border px-6 py-4">
            <button
              type="button"
              onClick={onClose}
              className="cursor-pointer rounded-lg border border-border px-5 py-2.5 text-sm font-medium text-text-muted transition-colors duration-200 hover:bg-border/30 focus:outline-none focus:ring-2 focus:ring-secondary/30"
            >
              {t('common.close')}
            </button>
          </div>
        </div>
      </div>

      {claimLinkFor && (
        <ClaimLinkModal
          groupId={groupId}
          userId={claimLinkFor}
          memberName={claimLinkMember ? memberName(claimLinkMember) : ''}
          onClose={() => setClaimLinkFor(null)}
        />
      )}
    </>
  );
}
