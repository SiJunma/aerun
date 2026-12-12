import React, { useState } from 'react';
import { Lock, Save, ClipboardList, MapPin, Cake, Briefcase, Heart, Share2, User } from 'lucide-react';
import { useI18n } from '../../../../contexts/I18nProvider';
import { useAuth } from '../../../../contexts/AuthProvider';
import { useDesign } from '../../../../contexts/DesignProvider';
import AvatarUploader from '../../../common/AvatarUploader';
import ProfileHeroUploader from '../../../common/ProfileHeroUploader';
import RichEditor from '../../../common/RichEditor';
import BBCode from '../../../common/BBCode';
import ForumSpinner from '../../../common/ForumSpinner';
import { PROFILE_TAB_KEYS, PROFILE_TAB_SETTINGS_KEYS } from '../../hooks/useProfileForm';
import { resolveField } from '../../../../utils/text';

const ACCOUNT_DIRTY_KEYS = [...PROFILE_TAB_KEYS, ...PROFILE_TAB_SETTINGS_KEYS];

/**
 * ProfileAccountCard — atomic card for editing nickname, status line, avatar,
 * signature, biography, location, birthday, occupation, interests, and contacts.
 */
const ProfileAccountCard = ({
  uid,
  isOwn,
  profileData,
  formState,
}) => {
  const { t, lang } = useI18n();
  const { profile, settings, hasPermission, PERMISSIONS } = useAuth();
  const { resolvedDesign } = useDesign();

  const {
    canEditNickname,
    canEditAvatar,
    canEditStatus,
    canEditSignature,
    canEditBioProfile,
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
    customFieldDefs,
    customFieldValues,
    updateCustomFieldValue,
    isCustomFieldsDirty,
  } = formState;

  // Edit/Preview switch for the bio editor: preview re-renders the CURRENT
  // (unsaved) bio through the same BBCode path as the public profile, so what
  // is checked here is what visitors will see after Save.
  const [bioPreview, setBioPreview] = useState(false);

  const isDirty = isDirtyForKeys(ACCOUNT_DIRTY_KEYS) || hasStagedAvatar || hasStagedHero || isCustomFieldsDirty;
  const showReplyFields = isOwn ? hasPermission(PERMISSIONS.POST_REPLY) : true;

  const handleSubmit = (e) => {
    e.preventDefault();
    saveAccountTab();
  };

  return (
    <section className="ui-card profile-card">
      <header className="ui-card__header profile-card__header">
        <h2 className="ui-card__title">
          {isOwn ? t('profile.nav.account') : t('profile.nav.moderation_account')}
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
                canUpload={profile?.role !== 'pending'}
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
                canUpload={profile?.role !== 'pending'}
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
                <textarea
                  id="profile-signature"
                  rows={3}
                  className="ui-form__textarea"
                  value={accountFormData.signature}
                  onChange={(e) => updateField('signature', e.target.value)}
                  placeholder={t('profile.signature_help')}
                  disabled={!canEditSignature || !isOwn}
                />
              </div>
            </>
          )}

          <hr className="profile-divider" />
          <div className="profile-section-heading">
            <ClipboardList size={16} aria-hidden="true" />
            <span>{t('profile.additional_info')}</span>
            {!canEditBioProfile && <Lock size={14} className="profile-lock-icon" aria-hidden="true" />}
          </div>
          <p className="ui-form__hint">{t('profile.info_visibility_desc')}</p>

          <div className="profile-grid-2">
            <div className="ui-form__group">
              <label htmlFor="profile-location" className="ui-form__label profile-label-row">
                <MapPin size={14} aria-hidden="true" />
                <span>{t('profile.location')}</span>
              </label>
              <input
                id="profile-location"
                type="text"
                className="ui-form__control"
                value={accountFormData.location}
                onChange={(e) => updateField('location', e.target.value)}
                placeholder={t('profile.location_placeholder')}
                disabled={!canEditBioProfile}
              />
            </div>

            <div className="ui-form__group">
              <label htmlFor="profile-birthday" className="ui-form__label profile-label-row">
                <Cake size={14} aria-hidden="true" />
                <span>{t('profile.birthday')}</span>
              </label>
              <input
                id="profile-birthday"
                type="text"
                className="ui-form__control"
                value={accountFormData.birthday}
                onChange={(e) => updateField('birthday', e.target.value)}
                placeholder="e.g. 15 June"
                disabled={!canEditBioProfile}
              />
            </div>

            <div className="ui-form__group">
              <label htmlFor="profile-occupation" className="ui-form__label profile-label-row">
                <Briefcase size={14} aria-hidden="true" />
                <span>{t('profile.occupation')}</span>
              </label>
              <input
                id="profile-occupation"
                type="text"
                className="ui-form__control"
                value={accountFormData.occupation}
                onChange={(e) => updateField('occupation', e.target.value)}
                disabled={!canEditBioProfile}
              />
            </div>

            <div className="ui-form__group">
              <label htmlFor="profile-interests" className="ui-form__label profile-label-row">
                <Heart size={14} aria-hidden="true" />
                <span>{t('profile.interests')}</span>
              </label>
              <input
                id="profile-interests"
                type="text"
                className="ui-form__control"
                value={accountFormData.interests}
                onChange={(e) => updateField('interests', e.target.value)}
                disabled={!canEditBioProfile}
              />
            </div>
          </div>

          <div className="ui-form__group">
            <label htmlFor="profile-contacts" className="ui-form__label profile-label-row">
              <Share2 size={14} aria-hidden="true" />
              <span>{t('profile.contacts')}</span>
            </label>
            <textarea
              id="profile-contacts"
              rows={2}
              className="ui-form__textarea"
              value={accountFormData.contacts}
              onChange={(e) => updateField('contacts', e.target.value)}
              placeholder={t('profile.contacts_help')}
              disabled={!canEditBioProfile}
            />
          </div>

          <div className="ui-form__group">
            <label htmlFor="profile-bio" className="ui-form__label profile-label-row">
              <User size={14} aria-hidden="true" />
              <span>{t('profile.bio')}</span>
            </label>
            {/* The full post editor, same as the reply form: bio is BBCode
                and renders through BBCode on the public profile. No length
                cap in the editor: the server no longer enforces one, and the
                column cap is 65536 (migration 1798700000, parity with
                posts.content). */}
            <div className="ui-actions profile-bio-mode-toggle" role="group" aria-label={t('profile.bio')}>
              <button
                type="button"
                className={`ui-btn ui-btn--sm ${bioPreview ? 'ui-btn--secondary' : 'ui-btn--primary'}`}
                aria-pressed={!bioPreview}
                onClick={() => setBioPreview(false)}
              >
                {t('editor.edit')}
              </button>
              <button
                type="button"
                className={`ui-btn ui-btn--sm ${bioPreview ? 'ui-btn--primary' : 'ui-btn--secondary'}`}
                aria-pressed={bioPreview}
                onClick={() => setBioPreview(true)}
              >
                {t('editor.preview')}
              </button>
            </div>
            {bioPreview ? (
              <div className="profile-bio-preview" aria-live="polite">
                {accountFormData.bio?.trim() ? (
                  <div className="post-content profile-about-bio">
                    <BBCode authorId={isOwn ? profile?.uid : uid} authorRole={profile?.role}>
                      {accountFormData.bio}
                    </BBCode>
                  </div>
                ) : (
                  <p className="ui-muted profile-bio-preview__empty">{t('editor.preview_empty')}</p>
                )}
              </div>
            ) : (
              <RichEditor
                id="profile-bio"
                value={accountFormData.bio}
                onChange={(e) => updateField('bio', e.target.value)}
                placeholder={t('profile.bio_help')}
                rows={6}
                minHeight="160px"
                showDice={false}
                hideHotkeysButton
              />
            )}
            {!canEditBioProfile && <p className="ui-form__hint">{t('profile.info_visibility_desc')}</p>}
          </div>

          {/* Custom profile fields (§5): the editable set the server shipped
              for THIS actor. Values save through their own command inside
              saveAccountTab; the built-in profile PATCH never sees them.
              Server-side allowlist (§3.2/§3.3): a field the owner may not
              see — or may see but not edit — never arrives here at all, so
              there is no disabled-with-reason rendering on this surface.
              What remains non-editable is only the STAFF projection's
              deleted-account case, shipped with can_edit: false and the
              reason as a hint. The pf-<key> contract holds here too, so a
              theme sees the same surface in the form as on the public card. */}
          {Array.isArray(customFieldDefs) && customFieldDefs.length > 0 && (
            <>
              <hr className="profile-divider" />
              <div className="profile-section-heading">
                <ClipboardList size={16} aria-hidden="true" />
                <span>{t('profile.custom_fields_title')}</span>
              </div>
              {customFieldDefs.map((def) => {
                const label = resolveField(def.label, lang) || def.key;
                const value = customFieldValues?.[def.key] ?? '';
                const editable = def.can_edit !== false && !savingAccount;
                // The only reason the staff projection still ships is a
                // deleted account's frozen values; the owner's allowlist
                // never carries a reason at all (see the server contract).
                const hintKey = def.hidden_reason === 'deleted'
                  ? 'profile.custom_field_deleted'
                  : (!isOwn && def.visibility && def.visibility !== 'all'
                    ? 'profile.custom_field_staff_only'
                    : null);
                return (
                  <div
                    key={def.key}
                    className={`ui-form__group pf-${def.key}`}
                    data-profile-field={def.key}
                  >
                    <label htmlFor={`profile-custom-${def.key}`} className="ui-form__label profile-label-row">
                      <span>{label}</span>
                      {!editable && <Lock size={14} className="profile-lock-icon" aria-hidden="true" />}
                    </label>
                    {def.type === 'textarea' || def.type === 'html' ? (
                      <textarea
                        id={`profile-custom-${def.key}`}
                        rows={def.type === 'html' ? 4 : 3}
                        className="ui-form__textarea"
                        value={value}
                        disabled={!editable}
                        placeholder={resolveField(def.placeholder, lang) || undefined}
                        onChange={(e) => updateCustomFieldValue(def.key, e.target.value)}
                      />
                    ) : (
                      <input
                        id={`profile-custom-${def.key}`}
                        type="text"
                        className="ui-form__control"
                        value={value}
                        disabled={!editable}
                        placeholder={resolveField(def.placeholder, lang) || undefined}
                        maxLength={def.max_length > 0 ? def.max_length : undefined}
                        onChange={(e) => updateCustomFieldValue(def.key, e.target.value)}
                      />
                    )}
                    {hintKey && <p className="ui-form__hint">{t(hintKey)}</p>}
                  </div>
                );
              })}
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
