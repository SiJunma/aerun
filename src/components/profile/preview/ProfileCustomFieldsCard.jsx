import React from 'react';
import { useI18n } from '../../../contexts/I18nProvider';
import { resolveField } from '../../../utils/text';
import ProfileFieldValue from '../../common/ProfileFieldValue';

/**
 * ProfileCustomFieldsCard — the account's visible custom fields as their
 * own card, directly under the stats card (CONCEPT_CUSTOM_PROFILE_FIELDS.md
 * §5, as amended by the brief): always visible when there is anything to
 * show, and absent entirely when the server sent no visible filled fields
 * — an empty card is noise, not a placeholder.
 *
 * The server decides visibility (§3.2) and already filtered this list; the
 * card only renders it. Each row carries the layered base (the profile
 * info-row anatomy) plus the `pf-<key>` theme contract and
 * `data-profile-field`.
 */
const ProfileCustomFieldsCard = ({ viewedProfile }) => {
  const { t, lang } = useI18n();

  const fields = Array.isArray(viewedProfile?.custom_fields)
    ? viewedProfile.custom_fields.filter((field) => field?.value)
    : [];

  if (fields.length === 0) return null;

  const resolved = fields.map((field) => ({
    ...field,
    label: resolveField(field.label, lang) || field.key,
  }));

  return (
    <section className="ui-card profile-card profile-fields-card">
      <header className="ui-card__header profile-card__header">
        <h2 className="ui-card__title">{t('profile.custom_fields_title')}</h2>
      </header>
      <div className="ui-card__body">
        <dl className="profile-about-info-list">
          {resolved.map((field) => (
            <div
              key={field.key}
              className={`profile-about-info-row pf-${field.key}`}
              data-profile-field={field.key}
            >
              <dt className="profile-about-info-label">
                <span>{field.label}:</span>
              </dt>
              <dd className="profile-about-info-value">
                <ProfileFieldValue field={field} />
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
};

export default ProfileCustomFieldsCard;
