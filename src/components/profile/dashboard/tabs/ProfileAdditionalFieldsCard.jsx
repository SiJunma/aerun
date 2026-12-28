import React, { useState } from 'react';
import { Lock, Save } from 'lucide-react';
import { useI18n } from '../../../../contexts/I18nProvider';
import ForumSpinner from '../../../common/ForumSpinner';
import { resolveField } from '../../../../utils/text';

/**
 * ProfileAdditionalFieldsCard — admin-defined custom profile fields on their
 * own dashboard tab. The editable set is the server's per-actor projection:
 * the owner only receives fields they may see and edit; staff receive the
 * full admin-context set for a foreign account. Values save through the
 * dedicated profile-fields command, never through the built-in profile PATCH.
 */
const ProfileAdditionalFieldsCard = ({ isOwn, formState }) => {
  const { t, lang } = useI18n();
  const {
    customFieldDefs,
    customFieldValues,
    updateCustomFieldValue,
    isCustomFieldsDirty,
    saveCustomFieldsTab,
  } = formState;

  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      await saveCustomFieldsTab();
    } finally {
      setSaving(false);
    }
  };

  // Nothing editable for this actor (no definitions, none visible, none
  // owner-editable): ProfilePage never renders the tab item until the
  // projection settles non-empty, and this guard covers the bookmarked /
  // in-flight window so no empty form (whose Save can only answer "no
  // changes") ever paints.
  if (!Array.isArray(customFieldDefs) || customFieldDefs.length === 0) return null;

  return (
    <section className="ui-card profile-card">
      <header className="ui-card__header profile-card__header">
        <h2 className="ui-card__title">{t('profile.nav.additional_fields')}</h2>
        {isCustomFieldsDirty && (
          <span className="profile-dirty-badge">{t('profile.unsaved_changes')}</span>
        )}
      </header>
      <div className="ui-card__body">
        <form className="ui-form" onSubmit={handleSubmit}>
          {customFieldDefs.map((def) => {
            const label = resolveField(def.label, lang) || def.key;
            const placeholder = resolveField(def.placeholder, lang)
              || t(`profile.field_placeholders.${def.type}`);
            const value = customFieldValues?.[def.key] ?? '';
            const editable = def.can_edit !== false && !saving;
            const hintKey =
              def.hidden_reason === 'deleted'
                ? 'profile.custom_field_deleted'
                : !isOwn && def.visibility && def.visibility !== 'all'
                  ? 'profile.custom_field_staff_only'
                  : null;

            return (
              <div
                key={def.key}
                className={`ui-form__group pf-${def.key}`}
                data-profile-field={def.key}
              >
                <label
                  htmlFor={`profile-custom-${def.key}`}
                  className="ui-form__label profile-label-row"
                >
                  <span>{label}</span>
                  {!editable && (
                    <Lock size={14} className="profile-lock-icon" aria-hidden="true" />
                  )}
                </label>
                {def.type === 'textarea' || def.type === 'html' ? (
                  <textarea
                    id={`profile-custom-${def.key}`}
                    rows={def.type === 'html' ? 4 : 3}
                    className="ui-form__textarea"
                    value={value}
                    disabled={!editable}
                    placeholder={placeholder}
                    onChange={(e) => updateCustomFieldValue(def.key, e.target.value)}
                  />
                ) : (
                  <input
                    id={`profile-custom-${def.key}`}
                    type="text"
                    className="ui-form__control"
                    value={value}
                    disabled={!editable}
                    placeholder={placeholder}
                    maxLength={def.max_length > 0 ? def.max_length : undefined}
                    onChange={(e) => updateCustomFieldValue(def.key, e.target.value)}
                  />
                )}
                {hintKey && <p className="ui-form__hint">{t(hintKey)}</p>}
              </div>
            );
          })}

          <div className="ui-actions">
            <button type="submit" className="ui-btn ui-btn--primary" disabled={saving}>
              {saving ? (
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

export default ProfileAdditionalFieldsCard;
