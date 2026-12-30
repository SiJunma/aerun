import React from 'react';
import { Lock, Save } from 'lucide-react';
import { useI18n } from '../../../../contexts/I18nProvider';
import { useAuth } from '../../../../contexts/AuthProvider';
import { useDesign } from '../../../../contexts/DesignProvider';
import AvatarUploader from '../../../common/AvatarUploader';
import ProfileHeroUploader from '../../../common/ProfileHeroUploader';
import RichEditor from '../../../common/RichEditor';
import ForumSpinner from '../../../common/ForumSpinner';
import { ACCOUNT_TAB_KEYS, PROFILE_TAB_SETTINGS_KEYS } from '../../hooks/useProfileForm';

const ACCOUNT_DIRTY_KEYS = [...ACCOUNT_TAB_KEYS, ...PROFILE_TAB_SETTINGS_KEYS];

/**
 * ProfileAccountCard — «Данные аккаунта» tab: nickname, status line,
 * avatar, hero and signature. Location/birthday/occupation/interests/
 * contacts/bio live in ProfileAdditionalInfoCard (owner, 2026-12-29);
 * both tabs share the form state and save, dirty badges are per tab.
 */
const ProfileAccountCard = ({
  uid,
  isOwn,
  profileData,
  formState,
}) => {
  const { t } = useI18n();
  const { profile, settings, hasPermission, PERMISSIONS } = useAuth();
  const { resolvedDesign } = useDesign();

  const {
    canEditNickname,
    canEditAvatar,
    canEditStatus,
    canEditSignature,
  } = profileData;

  const {
    accountFormData,
    updateField,
    savingAccount,
    stagedAvatarPreview,
    hasStagedAvatar,
    stageMyAvatarFile,
    stageAvatarUrl,
    clearStagedAvatar,
    handleDeleteAvatar,
    stagedHeroPreview,
    hasStagedHero,
    stageMyHeroFile,
    stageHeroUrl,
    clearStagedHero,
    handleDeleteHero,
    isDirtyForKeys,
    saveAccountTab,
  } = formState;

  const isDirty = isDirtyForKeys(ACCOUNT_DIRTY_KEYS) || hasStagedAvatar || hasStagedHero;
  const showReplyFields = isOwn ? hasPermission(PERMISSIONS.POST_REPLY) : true;

  const handleSubmit = (e) => {
    e.preventDefault();
    saveAccountTab();
  };

  return (
    <section className="ui-card profile-card">
      <header className="ui-card__header profile-card__header">
        <h2 className="ui-card__title">
          {t('profile.nav.account')}
        </h2>
        {isDirty && <span className="profile-dirty-badge">{t('profile.unsaved_changes')}</span>}
      </header>
      <div className="ui-card__body">
        <form className="ui-form" onSubmit={handleSubmit}>
          <div className="ui-form__group">
            <label htmlFor="profile-nickname" className="ui-form__label profile-label-row">
              <span>{t('profile.nickname')}</span>
              {!canEditNickname && <Lock size={14} className="profile-lock-icon" aria-hidden="true" />}
            </label>
            <input
              id="profile-nickname"
              type="text"
              className="ui-form__control"
              value={accountFormData.nickname}
              onChange={(e) => updateField('nickname', e.target.value)}
              disabled={!canEditNickname}
            />
          </div>

          {showReplyFields && (
            <div className="ui-form__group">
              <div className="profile-split">
                <label htmlFor="profile-status-line" className="ui-form__label profile-label-row">
                  <span>{t('profile.status_line')}</span>
                  {!canEditStatus && <Lock size={14} className="profile-lock-icon" aria-hidden="true" />}
                </label>
                <span className="ui-muted">{(accountFormData.status_line || '').length}/30</span>
              </div>
              <input
                id="profile-status-line"
                type="text"
                className="ui-form__control"
                value={accountFormData.status_line}
                onChange={(e) => updateField('status_line', e.target.value)}
                maxLength={30}
                disabled={!canEditStatus}
              />
            </div>
          )}

          {canEditAvatar && (
            <div className="ui-form__group">
              <AvatarUploader
                label={<span className="ui-form__label">{t('profile.avatar')}</span>}
                value={accountFormData.avatar_url}
                name={accountFormData.nickname}
                customPlaceholder={resolvedDesign?.placeholderNoAvatar}
                onStage={stageMyAvatarFile}
                onStageUrl={stageAvatarUrl}
                stagedPreview={stagedAvatarPreview}
                onClearStaged={clearStagedAvatar}
                allowGifs={settings?.allowGifAvatars !== false}
                storagePath={`users/${uid}/avatar`}
                size={100}
                canUpload={profile?.status !== 'pending'}
                disabled={false}
              />
              {accountFormData.avatar_url && (
                <div>
                  <button
                    type="button"
                    className="ui-btn ui-btn--ghost ui-btn--danger ui-btn--sm"
                    onClick={() => handleDeleteAvatar(isOwn ? null : uid)}
                  >
                    {t('profile.avatar_delete')}
                  </button>
                </div>
              )}
            </div>
          )}

          {canEditAvatar && (
            <div className="ui-form__group">
              <ProfileHeroUploader
                label={<span className="ui-form__label">{t('profile.hero')}</span>}
                value={accountFormData.hero_url}
                onStage={stageMyHeroFile}
                onStageUrl={stageHeroUrl}
                stagedPreview={stagedHeroPreview}
                onClearStaged={clearStagedHero}
                canUpload={profile?.status !== 'pending'}
                disabled={false}
              />
              {accountFormData.hero_url && (
                <div>
                  <button
                    type="button"
                    className="ui-btn ui-btn--ghost ui-btn--danger ui-btn--sm"
                    onClick={() => handleDeleteHero(isOwn ? null : uid)}
                  >
                    {t('profile.hero_delete')}
                  </button>
                </div>
              )}
            </div>
          )}

          {showReplyFields && (
            <>
              <hr className="profile-divider" />
              <div className="ui-form__group">
                <label htmlFor="profile-signature" className="ui-form__label profile-label-row">
                  <span>{t('profile.signature')}</span>
                  {!canEditSignature && <Lock size={14} className="profile-lock-icon" aria-hidden="true" />}
                </label>
                <fieldset disabled={!canEditSignature} className="profile-signature-fieldset">
                  <RichEditor
                    id="profile-signature"
                    value={accountFormData.signature}
                    onChange={(e) => updateField('signature', e.target.value)}
                    placeholder={t('profile.signature_help')}
                    rows={3}
                    minHeight="96px"
                    showDice={false}
                    hideHotkeysButton
                  />
                </fieldset>
              </div>
            </>
          )}

          <div className="ui-actions">
            <button type="submit" className="ui-btn ui-btn--primary" disabled={savingAccount}>
              {savingAccount ? (
                <>
                  <ForumSpinner size="sm" />
                  <span>{t('common.loading')}</span>
                </>
              ) : (
                <>
                  <Save size={16} />
                  <span>{t('common.save')}</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </section>
  );
};

export default ProfileAccountCard;
