import React, { useState, useEffect } from 'react';
import { Shield, ShieldAlert, Ban, CheckCircle, Trash2 } from 'lucide-react';
import { useI18n } from '../../../../contexts/I18nProvider';
import { useAuth } from '../../../../contexts/AuthProvider';
import { useToast } from '../../../../contexts/ToastProvider';
import { updateUserRole, banUser, unbanUser, approveUser, deleteUser } from '../../../../api/admin';
import ConfirmModal from '../../../common/ConfirmModal';
import BanFields from '../../../admin/BanFields';
import ForumRoleBadge from '../../../common/ForumRoleBadge';
import ForumSpinner from '../../../common/ForumSpinner'
import { CustomSelect } from '../../../../components/common/CustomSelect';

/**
 * ProfileModerationCard — staff-only role assignment and ban/unban/approve
 * sanctions, mirroring AdminPage's server matrix.
 */
const ProfileModerationCard = ({
  uid,
  profileData,
  onRequestConfirm,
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
    canDeleteTarget,
    assignableRoles,
  } = profileData;

  const [selectedRole, setSelectedRole] = useState(viewedProfile?.role || 'player');
  const [notifyRoleChange, setNotifyRoleChange] = useState(true);
  const [busy, setBusy] = useState(false);
  const [banOpen, setBanOpen] = useState(false);
  const [banReason, setBanReason] = useState('');
  const [banUntilDate, setBanUntilDate] = useState('');
  const [banUntilTime, setBanUntilTime] = useState('');
  const [deleteOpen, setDeleteOpen] = useState(false);

  useEffect(() => {
    if (viewedProfile?.role) {
      setSelectedRole(viewedProfile.role);
    }
  }, [viewedProfile?.role]);

  const canEditRole = !isDeletedProfile && canChangeRoleOf(viewedProfile?.role);
  const canBan = !isDeletedProfile
    && hasPermission(PERMISSIONS.BAN_USERS)
    && canSanctionTarget(viewedProfile?.role);
  const canDelete = !isDeletedProfile && canDeleteTarget?.(viewedProfile?.role);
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
      </header>
      <div className="ui-card__body ui-stack ui-stack--switch">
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

        {!canEditRole && !isDeletedProfile && (
          <div className="ui-form">
            <div className="profile-section-heading">
              <Shield size={16} aria-hidden="true" />
              <span>{t('profile.moderation_role_section')}</span>
            </div>
            <div>
              <ForumRoleBadge
                roleId={viewedProfile?.role}
                status={viewedProfile?.status}
                userEmail={viewedProfile?.email}
                isDeleted={isDeletedProfile}
                className="profile-moderation__role-chip"
              />
            </div>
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
              <CustomSelect
                id="moderation-role-select"
                ariaLabel={t('profile.account_role')}
                value={selectedRole}
                onChange={setSelectedRole}
                options={assignableRoles.map((r) => ({ value: r.id, label: r.name }))}
                disabled={busy}
              />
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

        {(canApprove || canBan || canDelete) && (
          <>
            {canEditRole && <hr className="profile-divider" />}
            <div className="ui-stack ui-stack--switch">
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
                    onClick={() => {
                      setBanReason('');
                      setBanUntilDate('');
                      setBanUntilTime('');
                      setBanOpen(true);
                    }}
                  >
                    <Ban size={16} />
                    <span>{t('profile.moderation_ban')}</span>
                  </button>
                )}

                {canDelete && (
                  <button
                    type="button"
                    className="ui-btn ui-btn--secondary ui-btn--danger"
                    disabled={busy}
                    onClick={() => setDeleteOpen(true)}
                  >
                    <Trash2 size={16} />
                    <span>{t('profile.moderation_delete')}</span>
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

      </div>
      <ConfirmModal
        show={banOpen}
        onHide={() => setBanOpen(false)}
        title={t('admin.users.confirm_ban_title')}
        message={t('admin.users.confirm_ban_message')}
        onConfirm={async () => {
          const until = banUntilDate ? `${banUntilDate}T${banUntilTime || '00:00'}` : '';
          setBusy(true);
          try {
            await banUser(uid, profile?.uid, { reason: banReason.trim(), until });
            setViewedProfile((prev) => (prev ? { ...prev, status: 'banned' } : prev));
            showToast(t('profile.moderation_banned_success'));
          } catch (err) {
            showToast(err?.message || t('profile.moderation_action_error'), 'danger');
          } finally {
            setBusy(false);
          }
        }}
      >
        <BanFields
          idPrefix="profile-ban"
          reason={banReason}
          onReasonChange={setBanReason}
          untilDate={banUntilDate}
          untilTime={banUntilTime}
          onUntilDateChange={(value) => {
            setBanUntilDate(value);
            if (!value) setBanUntilTime('');
            else if (!banUntilTime) setBanUntilTime('00:00');
          }}
          onUntilTimeChange={setBanUntilTime}
        />
      </ConfirmModal>
      <ConfirmModal
        show={deleteOpen}
        onHide={() => setDeleteOpen(false)}
        title={t('admin.users.confirm_delete_title')}
        message={t('admin.users.confirm_delete_message_named', { nickname: name })}
        onConfirm={async () => {
          setBusy(true);
          try {
            await deleteUser(uid, profile?.uid, {});
            setViewedProfile((prev) => (prev ? { ...prev, deleted: true } : prev));
            showToast(t('profile.moderation_deleted_success'));
          } catch (err) {
            showToast(err?.message || t('profile.moderation_action_error'), 'danger');
          } finally {
            setBusy(false);
          }
        }}
      />
    </section>
  );
};

export default ProfileModerationCard;
