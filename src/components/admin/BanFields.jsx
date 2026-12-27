import React from 'react';
import { useI18n } from '../../contexts/I18nProvider';

/**
 * BanFields — reason + optional until (date and 24-hour time as two
 * fields: a native datetime-local renders in the OS locale's 12-hour
 * AM/PM format, which cannot be switched by attribute). Shared by the
 * admin users ban dialog and the profile moderation card so both ask
 * for exactly the same thing. The caller composes the server value as
 * `YYYY-MM-DDTHH:MM` from the two parts.
 */
const BanFields = ({
  idPrefix = 'ban',
  reason,
  onReasonChange,
  untilDate,
  untilTime,
  onUntilDateChange,
  onUntilTimeChange,
}) => {
  const { t } = useI18n();
  return (
    <>
      <label className="admin-confirm__label admin-confirm__label--first" htmlFor={`${idPrefix}-reason-input`}>
        {t('admin.users.ban_reason_label')}
      </label>
      <input
        id={`${idPrefix}-reason-input`}
        type="text"
        className="ui-form__control admin-confirm__control"
        value={reason}
        placeholder={t('admin.users.ban_reason_placeholder')}
        onChange={(e) => onReasonChange(e.target.value)}
      />
      <label className="admin-confirm__label" htmlFor={`${idPrefix}-until-input`}>
        {t('admin.users.ban_until_label')}
      </label>
      <div className="admin-confirm__datetime">
        <input
          id={`${idPrefix}-until-input`}
          type="date"
          className="ui-form__control admin-confirm__control--tight"
          value={untilDate}
          onChange={(e) => onUntilDateChange(e.target.value)}
        />
        <input
          id={`${idPrefix}-until-time-input`}
          type="time"
          className="ui-form__control admin-confirm__control--tight"
          value={untilTime}
          onChange={(e) => onUntilTimeChange(e.target.value)}
          aria-label={t('admin.users.ban_until_time_label')}
        />
      </div>
      <p className="admin-confirm__hint">{t('admin.users.ban_until_hint')}</p>
    </>
  );
};

export default BanFields;
