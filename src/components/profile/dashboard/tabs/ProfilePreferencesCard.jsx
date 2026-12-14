import React from 'react';
import { Save } from 'lucide-react';
import { useI18n } from '../../../../contexts/I18nProvider';
import { useAuth } from '../../../../contexts/AuthProvider';
import { SUPPORTED_LANGUAGES } from '../../../../i18n/languages';
import ForumSpinner from '../../../common/ForumSpinner';
import { CustomSelect } from '../../../../components/common/CustomSelect';
import { PREFERENCES_TAB_KEYS } from '../../hooks/useProfileForm';
import { isThemeChoiceAllowed } from '../../../../utils/designForce';

/**
 * ProfilePreferencesCard — owner-only interface language, theme/custom design
 * picker, and reputation privacy switches.
 */
const ProfilePreferencesCard = ({ profileData, formState }) => {
  const { t } = useI18n();
  const { profile, settings } = useAuth();
  const { designs, builtinThemeLabel, builtinThemeVisible } = profileData;
  const {
    accountFormData,
    updateField,
    savingAccount,
    isDirtyForKeys,
    savePreferencesTab,
  } = formState;

  const isDirty = isDirtyForKeys(PREFERENCES_TAB_KEYS);
  const customDesigns = designs.filter((d) => d.isActive && d.showInList);
  // Theme-choice master toggle: OFF removes the picker entirely — the
  // member simply sees the admin-set default design (the resolver ignores
  // any saved theme while choice is off, so showing a select would only
  // offer choices that do not apply).
  const themeChoiceAllowed = isThemeChoiceAllowed(settings);

  const handleSubmit = (e) => {
    e.preventDefault();
    savePreferencesTab();
  };

  return (
    <section className="ui-card profile-card">
      <header className="ui-card__header profile-card__header">
        <h2 className="ui-card__title">{t('profile.nav.preferences')}</h2>
        {isDirty && <span className="profile-dirty-badge">{t('profile.unsaved_changes')}</span>}
      </header>
      <div className="ui-card__body">
        <form className="ui-form" onSubmit={handleSubmit}>
          <div className="profile-grid-2">
            <div className="ui-form__group">
              <label htmlFor="profile-language" className="ui-form__label">
                {t('profile.language')}
              </label>
              <CustomSelect
                id="profile-language"
                value={accountFormData.language}
                onChange={(val) => updateField('language', val)}
                options={SUPPORTED_LANGUAGES.map((lng) => ({
                  value: lng.code,
                  label: t(lng.labelKey),
                }))}
                ariaLabel={t('profile.language')}
              />
            </div>

            {themeChoiceAllowed && (
            <div className="ui-form__group">
              <label htmlFor="profile-theme" className="ui-form__label">
                {t('profile.theme')}
              </label>
              <CustomSelect
                id="profile-theme"
                value={accountFormData.theme}
                onChange={(val) => updateField('theme', val)}
                options={[
                  ...(['light', 'dark', 'neutral'].filter(builtinThemeVisible).map((key) => ({
                    value: key,
                    label: builtinThemeLabel(key),
                  }))),
                  ...(customDesigns.length > 0
                    ? [{
                      group: true,
                      label: t('profile.custom_designs'),
                      options: customDesigns.map((d) => ({
                        value: d.id,
                        label: d.name,
                      }))}
                    ]
                    : []),
                ]}
                ariaLabel={t('profile.theme')}
              />
            </div>
            )}
          </div>

          {profile?.role !== 'spectator' && (
            <>
              <hr className="profile-divider" />
              <div className="profile-section-heading">
                <span>{t('profile.rep_privacy_title')}</span>
              </div>
              <div className="ui-stack ui-stack--switch">
                <label className="ui-switch" htmlFor="rep-history-switch">
                  <input
                    id="rep-history-switch"
                    type="checkbox"
                    className="ui-switch__input"
                    checked={accountFormData.rep_show_history}
                    onChange={(e) => updateField('rep_show_history', e.target.checked)}
                  />
                  <span>{t('profile.rep_privacy_show_history')}</span>
                </label>
                <label className="ui-switch" htmlFor="rep-comments-switch">
                  <input
                    id="rep-comments-switch"
                    type="checkbox"
                    className="ui-switch__input"
                    checked={accountFormData.rep_show_comments}
                    onChange={(e) => updateField('rep_show_comments', e.target.checked)}
                  />
                  <span>{t('profile.rep_privacy_show_comments')}</span>
                </label>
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

export default ProfilePreferencesCard;
