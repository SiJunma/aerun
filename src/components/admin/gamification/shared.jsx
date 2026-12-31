import React, { useState } from 'react';
import { Plus } from 'lucide-react';
import { useI18n } from '../../../contexts/I18nProvider';
import { useAuth } from '../../../contexts/AuthProvider';
import { useToast } from '../../../contexts/ToastProvider';
import { saveSystemToggle } from '../../../api/gamification-settings';
export { economySettingsFormFrom, economySettingsPayload } from '../../../api/gamification-settings';

/**
 * Shared pieces of the gamification admin sections (economy / shop /
 * rules / rewards / inventory / achievements). The first four were
 * one EconomyTab; everything more than one of them needs lives here
 * exactly once —
 * labels, the economy-settings form mapping, the create action and the
 * system toggle card — instead of a copy per section.
 */

// Bilingual admin-defined names follow the interface language, with the
// other language as the fallback (never a hardcoded EN-first order).
export const makeLocalized = (lang) => (obj) => obj?.[lang] || obj?.en || obj?.ru || '';

export const kindLabel = (t, kind) => ({
  profile_field: t('admin.economy_settings.kind_profile_field'),
  item: t('admin.economy_settings.kind_item'),
  award: t('admin.economy_settings.kind_award'),
  nickname_color: t('admin.economy_settings.kind_nickname_color'),
  mask_slot: t('admin.economy_settings.kind_mask_slot'),
  nickname_token: t('admin.economy_settings.kind_nickname_token'),
  status_style: t('admin.economy_settings.kind_status_style'),
}[kind] || kind);

export const triggerLabel = (t, trigger) => ({
  post_created: t('admin.economy_settings.trigger_post_created'),
  topic_created: t('admin.economy_settings.trigger_topic_created'),
  topic_replies: t('admin.economy_settings.trigger_topic_replies'),
  post_count_milestone: t('admin.economy_settings.trigger_post_count_milestone'),
  game_post_milestone: t('admin.economy_settings.trigger_game_post_milestone'),
  account_age: t('admin.economy_settings.trigger_account_age'),
  daily_visit: t('admin.economy_settings.trigger_daily_visit'),
  streak_milestone: t('admin.economy_settings.trigger_streak_milestone'),
  post_in_topic: t('admin.economy_settings.trigger_post_in_topic'),
  first_post_of: t('admin.economy_settings.trigger_first_post_of'),
}[trigger] || trigger);

// "Create new" primary action (actions card): the create/edit form is
// always open in its card below, so starting a new entry clears any
// edit draft and puts the cursor in its first field. The form's own
// submit row stays inside the card.
export const CreateActionButton = ({ label, clearForm, fieldId }) => (
  <button
    type="button"
    className="ui-btn ui-btn--primary"
    onClick={() => {
      clearForm(null);
      requestAnimationFrame(() => document.getElementById(fieldId)?.focus());
    }}
  >
    <Plus size={16} aria-hidden="true" /> {label}
  </button>
);

/**
 * One system master toggle (economy / rewards / inventory /
 * achievements), living in its section
 * header and in forum Settings → Features. The write is a partial
 * global-settings PATCH carrying only this key (updateGlobalSettings
 * merges, never replaces), so flipping it cannot clobber other forum
 * settings; the switch itself is controlled by the settings snapshot,
 * so a refused write simply leaves it where it was.
 */
export const useSystemToggle = (key) => {
  const { t } = useI18n();
  const { settings, user } = useAuth();
  const { showToast } = useToast();
  const [busy, setBusy] = useState(false);
  const enabled = Boolean(settings?.[key]);
  const onToggle = async (next) => {
    if (busy) return;
    setBusy(true);
    try {
      await saveSystemToggle(key, next, user?.uid);
      showToast(t('admin.settings.success'), 'success');
    } catch (err) {
      showToast(err?.message || t('admin.settings.error'), 'danger');
    } finally {
      setBusy(false);
    }
  };
  return { enabled, busy, onToggle };
};

// The toggle card under a section header: switch + what it freezes +
// (while the system is off) the notice that configuration below stays
// editable. Same card rhythm as the rest of the admin.
export const SystemToggleCard = ({ id, label, help, checked, busy = false, onToggle, notice }) => (
  <div className="ui-card">
    <div className="ui-card__body ui-form">
      <div className="ui-form__group">
        <label className="ui-switch" htmlFor={id}>
          <input
            type="checkbox"
            id={id}
            className="ui-switch__input"
            checked={Boolean(checked)}
            disabled={busy}
            onChange={(e) => onToggle(e.target.checked)}
          />
          {label}
        </label>
        {help && <div className="ui-form__hint">{help}</div>}
      </div>
      {notice && <p className="ui-notice ui-notice--warning">{notice}</p>}
    </div>
  </div>
);
