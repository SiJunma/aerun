import React, { useId, useState } from 'react';
import { CalendarClock, X } from 'lucide-react';

import ForumModal from '../common/ForumModal';
import { useI18n } from '../../contexts/I18nProvider';
import { timeZoneLabel } from '../../utils/timezones';
import { TooltipTrigger } from '../common/Tooltip';
import {
  formatScheduledLabel,
  scheduledPickerValues,
  scheduledWallTimeToISO,
  userTimeZone,
} from '../../utils/scheduled';

/**
 * SchedulePostControls: the one scheduling affordance shared by the reply
 * composer, the draft editor and the scheduled-post editor.
 *
 * - Inline «Schedule post» button; once a time is chosen its label becomes
 *   «Edit publication date» (concept §2).
 * - The chosen time shows as a plate under the form with a remove control;
 *   removing it returns the form to an ordinary immediate post/draft.
 * - The picker is a ForumModal with date + 24-hour time fields (the ban
 *   dialog's pattern: a native datetime-local renders 12-hour AM/PM in the
 *   OS locale and cannot be switched), interpreted in the USER's browser
 *   timezone (never the forum timezone),
 *   with past-time validation before anything is submitted.
 *
 * Value contract: `value` is a UTC ISO instant or null; onChange receives
 * the same. The parent owns submission — this component only picks a time.
 */
const SchedulePostControls = ({ value, onChange, t, disabled = false, allowPick = true }) => {
  const { lang } = useI18n();
  const [open, setOpen] = useState(false);
  const [dateValue, setDateValue] = useState('');
  const [timeValue, setTimeValue] = useState('');
  const [error, setError] = useState('');
  // Several controls can mount at once (one per scheduled card on the
  // drafts page), so the picker field ids must be per-instance.
  const fieldId = useId().replace(/[^a-zA-Z0-9_-]/g, '');

  const openPicker = () => {
    const initial = scheduledPickerValues(value);
    setDateValue(initial.date);
    setTimeValue(initial.time);
    setError('');
    setOpen(true);
  };

  const confirm = () => {
    const iso = scheduledWallTimeToISO(dateValue, timeValue);
    if (!iso) {
      setError(t('scheduled.invalid_error'));
      return;
    }
    if (new Date(iso).getTime() <= Date.now()) {
      setError(t('scheduled.past_error'));
      return;
    }
    onChange(iso);
    setOpen(false);
  };

  return (
    <div className="scheduled-controls" data-scheduled-controls="">
      {allowPick && (
        <button
          type="button"
          className="ui-btn ui-btn--secondary ui-btn--sm scheduled-controls__btn"
          onClick={openPicker}
          disabled={disabled}
        >
          <CalendarClock size={14} aria-hidden="true" />
          {value ? t('scheduled.edit_date_btn') : t('scheduled.schedule_btn')}
        </button>
      )}

      {value && (
        <div className="ui-notice scheduled-controls__plate" role="status">
          <CalendarClock size={16} aria-hidden="true" />
          <span>
            {t('scheduled.plate', { date: formatScheduledLabel(value) })}
          </span>
          <TooltipTrigger content={t('scheduled.remove')}>
            <button
              type="button"
              className="ui-btn ui-btn--ghost ui-btn--icon scheduled-controls__remove"
              onClick={() => onChange(null)}
              disabled={disabled}
              aria-label={t('scheduled.remove')}
            >
              <X size={16} aria-hidden="true" />
            </button>
          </TooltipTrigger>
        </div>
      )}

      <ForumModal
        show={open}
        onHide={() => setOpen(false)}
        title={t('scheduled.modal_title')}
        size="md"
        footer={(
          <>
            <button
              type="button"
              className="ui-btn ui-btn--outline-secondary"
              onClick={() => setOpen(false)}
            >
              {t('common.cancel')}
            </button>
            <button
              type="button"
              className="ui-btn ui-btn--primary"
              onClick={confirm}
            >
              {t('scheduled.confirm')}
            </button>
          </>
        )}
      >
        <form
          className="ui-form"
          onSubmit={(e) => { e.preventDefault(); confirm(); }}
        >
          <div className="ui-form__group">
            <label className="ui-form__label" htmlFor={`scheduled-date-${fieldId}`}>
              {t('scheduled.date_label')}
            </label>
            <input
              id={`scheduled-date-${fieldId}`}
              type="date"
              className="ui-form__control"
              value={dateValue}
              onChange={(e) => setDateValue(e.target.value)}
              required
            />
          </div>
          <div className="ui-form__group">
            <label className="ui-form__label" htmlFor={`scheduled-time-${fieldId}`}>
              {t('scheduled.time_label')}
            </label>
            <input
              id={`scheduled-time-${fieldId}`}
              type="time"
              className="ui-form__control"
              value={timeValue}
              onChange={(e) => setTimeValue(e.target.value)}
              required
            />
            <div className="ui-form__hint">
              {t('scheduled.timezone_hint', { tz: timeZoneLabel(userTimeZone(), lang) })}
            </div>
          </div>
          {error && (
            <div className="ui-form__error" role="alert">{error}</div>
          )}
        </form>
      </ForumModal>
    </div>
  );
};

export default SchedulePostControls;
