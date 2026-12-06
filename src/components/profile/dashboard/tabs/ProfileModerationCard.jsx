import React, { useState, useEffect } from 'react';
import { Shield, ShieldAlert, Ban, CheckCircle, Trash2 } from 'lucide-react';
import { useI18n } from '../../../../contexts/I18nProvider';
import { useAuth } from '../../../../contexts/AuthProvider';
import { useToast } from '../../../../contexts/ToastProvider';
import { updateUserRole, banUser, unbanUser, approveUser } from '../../../../api/admin';
import ForumRoleBadge from '../../../common/ForumRoleBadge';
import ForumSpinner from '../../../common/ForumSpinner';

/**
 * ProfileModerationCard — staff-only role assignment, ban/unban/approve
 * sanctions, and deleted-user post purge, mirroring AdminPage's server matrix.
 */
const ProfileModerationCard = ({
  uid,
  profileData,
  onRequestConfirm,
  onDeleteAllPosts,
}) => {
  const { t } = useI18n();
  const { profile, hasPermission, PERMISSIONS } = useAuth();
  const { showToast } = useToast();

  const {
    viewedProfile,
    setViewedProfile,
    isDeletedProfile,
    isPendingProfile,
    canChangeRoleOf,
    canSanctionTarget,
    assignableRoles,
    canDeleteUsers,
  } = profileData;

  const [selectedRole, setSelectedRole] = useState(viewedProfile?.role || 'player');
  const [notifyRoleChange, setNotifyRoleChange] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (viewedProfile?.role) {
      setSelectedRole(viewedProfile.role);
    }
  }, [viewedProfile?.role]);

  const canEditRole = !isDeletedProfile && canChangeRoleOf(viewedProfile?.role);
  const canBan = !isDeletedProfile
    && hasPermission(PERMISSIONS.BAN_USERS)
    && canSanctionTarget(viewedProfile?.role);
  const canApprove = !isDeletedProfile
    && isPendingProfile
    && hasPermission(PERMISSIONS.APPROVE_USERS)
    && canSanctionTarget(viewedProfile?.role);

  const handleSaveRole = async (e) => {
    e.preventDefault();
    if (!canChangeRoleOf(viewedProfile?.role)) {
      showToast(t('admin.users.error_role_forbidden'), 'danger');
      return;
    }
    if (!assignableRoles.some((r) => r.id === selectedRole)) {
      showToast(t('admin.users.error_role_forbidden'), 'danger');
      return;
    }
    setBusy(true);
    try {
      await updateUserRole(uid, selectedRole, profile?.uid, notifyRoleChange);
      setViewedProfile((prev) => (prev ? { ...prev, role: selectedRole } : prev));
      showToast(t('profile.moderation_role_updated'));
    } catch (err) {
      console.error(err);
      showToast(err?.message || t('profile.moderation_action_error'), 'danger');
    } finally {
      setBusy(false);
    }
  };

  const runStatusAction = ({ title, message, action, nextStatus, successKey }) => {
    const perform = async () => {
      setBusy(true);
      try {
        await action();
        setViewedProfile((prev) => (prev ? { ...prev, status: nextStatus } : prev));
        showToast(t(successKey));
      } catch (err) {
        console.error(err);
        showToast(err?.message || t('profile.moderation_action_error'), 'danger');
      } finally {
        setBusy(false);
      }
    };
    if (onRequestConfirm) {
      onRequestConfirm({ title, message, onConfirm: perform });
    } else {
      perform();
    }
  };

  const isBanned = viewedProfile?.status === 'banned';
  const name = viewedProfile?.nickname || '';

  return (
    <section className="ui-card profile-card">
      <header className="ui-card__header profile-card__header">
        <h2 className="ui-card__title">{t('profile.nav.moderation')}</h2>
        <ForumRoleBadge
          roleId={viewedProfile?.role}
          status={viewedProfile?.status}
          userEmail={viewedProfile?.email}
          isDeleted={isDeletedProfile}
        />
      </header>
      <div className="ui-card__body ui-stack">
        {isDeletedProfile && (
          <div className="ui-notice ui-notice--warning">
            {t('profile.moderation_deleted_notice')}
          </div>
        )}

        {!isDeletedProfile && !canEditRole && !canBan && !canApprove && (
          <div className="ui-notice ui-notice--warning">
            {t('profile.moderation_no_permission')}
          </div>
        )}

        {canEditRole && (
          <form className="ui-form" onSubmit={handleSaveRole}>
            <div className="profile-section-heading">
              <Shield size={16} aria-hidden="true" />
              <span>{t('profile.moderation_role_section')}</span>
            </div>
            <div className="ui-form__group">
              <label htmlFor="moderation-role-select" className="ui-form__label">
                {t('profile.account_role')}
              </label>
              <select
                id="moderation-role-select"
                className="ui-form__select"
                value={selectedRole}
                onChange={(e) => setSelectedRole(e.target.value)}
                disabled={busy}
              >
                {assignableRoles.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
            </div>
            <label className="ui-switch" htmlFor="moderation-notify-role">
              <input
                id="moderation-notify-role"
                type="checkbox"
                className="ui-switch__input"
                checked={notifyRoleChange}
                onChange={(e) => setNotifyRoleChange(e.target.checked)}
                disabled={busy}
              />
              <span>{t('profile.moderation_notify_role_change')}</span>
            </label>
            <div className="ui-actions">
              <button
                type="submit"
                className="ui-btn ui-btn--primary"
                disabled={busy || selectedRole === viewedProfile?.role}
              >
                {busy ? <ForumSpinner size="sm" /> : <span>{t('profile.moderation_role_save')}</span>}
              </button>
            </div>
          </form>
        )}

        {(canApprove || canBan) && (
          <>
            {canEditRole && <hr className="profile-divider" />}
            <div className="ui-stack">
              <div className="profile-section-heading">
                <ShieldAlert size={16} aria-hidden="true" />
                <span>{t('profile.moderation_sanctions_section')}</span>
              </div>
              <div className="ui-actions">
                {canApprove && (
                  <button
                    type="button"
                    className="ui-btn ui-btn--secondary ui-btn--activate"
                    disabled={busy}
                    onClick={() =>
                      runStatusAction({
                        title: t('profile.moderation_approve'),
                        message: t('profile.moderation_approve_confirm', { name }),
                        action: () => approveUser(uid, profile?.uid),
                        nextStatus: 'active',
                        successKey: 'profile.moderation_approved_success',
                      })
                    }
                  >
                    <CheckCircle size={16} />
                    <span>{t('profile.moderation_approve')}</span>
                  </button>
                )}

                {canBan && !isBanned && (
                  <button
                    type="button"
                    className="ui-btn ui-btn--secondary ui-btn--danger"
                    disabled={busy}
                    onClick={() =>
                      runStatusAction({
                        title: t('profile.moderation_ban'),
                        message: t('profile.moderation_ban_confirm', { name }),
                        action: () => banUser(uid, profile?.uid),
                        nextStatus: 'banned',
                        successKey: 'profile.moderation_banned_success',
                      })
                    }
                  >
                    <Ban size={16} />
                    <span>{t('profile.moderation_ban')}</span>
                  </button>
                )}

                {canBan && isBanned && (
                  <button
                    type="button"
                    className="ui-btn ui-btn--secondary ui-btn--activate"
                    disabled={busy}
                    onClick={() =>
                      runStatusAction({
                        title: t('profile.moderation_unban'),
                        message: t('profile.moderation_unban_confirm', { name }),
                        action: () => unbanUser(uid, profile?.uid),
                        nextStatus: 'active',
                        successKey: 'profile.moderation_unbanned_success',
                      })
                    }
                  >
                    <CheckCircle size={16} />
                    <span>{t('profile.moderation_unban')}</span>
                  </button>
                )}
              </div>
            </div>
          </>
        )}

        {canDeleteUsers && (
          <>
            <hr className="profile-divider" />
            <div className="ui-actions">
              <button
                type="button"
                className="ui-btn ui-btn--ghost ui-btn--danger"
                disabled={busy}
                onClick={onDeleteAllPosts}
              >
                <Trash2 size={16} />
                <span>{t('profile.delete_all_posts')}</span>
              </button>
            </div>
          </>
        )}
      </div>
    </section>
  );
};

export default ProfileModerationCard;
