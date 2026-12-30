import React, { useState } from 'react';
import { Lock, Save, MapPin, Cake, Briefcase, Heart, Share2, User } from 'lucide-react';
import { useI18n } from '../../../../contexts/I18nProvider';
import { useAuth } from '../../../../contexts/AuthProvider';
import RichEditor from '../../../common/RichEditor';
import BBCode from '../../../common/BBCode';
import ForumSpinner from '../../../common/ForumSpinner';
import { ADDITIONAL_INFO_TAB_KEYS } from '../../hooks/useProfileForm';

/**
 * ProfileAdditionalInfoCard — «Дополнительная информация» tab (owner,
 * 2026-12-29): location, birthday, occupation, interests, contacts and
 * bio, split out of ProfileAccountCard into its own dashboard tab.
 * Shares the account form state and save with the account tab; only
 * the dirty badge is scoped to this tab's keys.
 */
const ProfileAdditionalInfoCard = ({
  uid,
  isOwn,
  profileData,
  formState,
}) => {
  const { t } = useI18n();
  const { profile } = useAuth();
  const { canEditBioProfile } = profileData;
  const {
    accountFormData,
    updateField,
    savingAccount,
    isDirtyForKeys,
    saveAccountTab,
  } = formState;

  // Edit/Preview switch for the bio editor: preview re-renders the CURRENT
  // (unsaved) bio through the same BBCode path as the public profile, so what
  // is checked here is what visitors will see after Save.
  const [bioPreview, setBioPreview] = useState(false);

  const isDirty = isDirtyForKeys(ADDITIONAL_INFO_TAB_KEYS);

  const handleSubmit = (e) => {
    e.preventDefault();
    saveAccountTab();
  };

  return (
    <section className="ui-card profile-card">
      <header className="ui-card__header profile-card__header">
        <h2 className="ui-card__title">
          {t('profile.nav.additional_info')}
          {!canEditBioProfile && <Lock size={14} className="profile-lock-icon" aria-hidden="true" />}
        </h2>
        {isDirty && <span className="profile-dirty-badge">{t('profile.unsaved_changes')}</span>}
      </header>
      <div className="ui-card__body">
        <form className="ui-form" onSubmit={handleSubmit}>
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

export default ProfileAdditionalInfoCard;
