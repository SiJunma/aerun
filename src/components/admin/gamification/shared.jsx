import React, { useState } from 'react';
import { Plus } from 'lucide-react';
import { useI18n } from '../../../contexts/I18nProvider';
import { useAuth } from '../../../contexts/AuthProvider';
import { useToast } from '../../../contexts/ToastProvider';
import { updateGlobalSettings } from '../../../api/admin';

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

// The economy admin settings form, mapped once for both writers: the
// Currency tab (the whole form) and the Rules section (the automation
// switch, which saves the full payload with its one flag flipped, so a
// save from either place preserves the other's values). Inventory and
// awards/inventory are NOT here any more — they belong to the rewards
// and inventory systems and their global toggles, not to economy
// sub-switches.
export const economySettingsFormFrom = (s = {}) => ({
  name_ru_one: s.names?.ru_one || '',
  name_ru_few: s.names?.ru_few || '',
  name_ru_many: s.names?.ru_many || '',
  name_en_one: s.names?.en_one || '',
  name_en_other: s.names?.en_other || '',
  // Simplified currency icon (owner, 2026-12-30): text OR image,
  // before/after the number. Legacy emoji becomes the text.
  icon_mode: s.icon_mode === 'image' || (!s.icon_mode && s.icon_url) ? 'image' : 'text',
  icon_position: s.icon_position === 'after' ? 'after' : 'before',
  icon_text: s.icon_text ?? s.symbol ?? s.icon_emoji ?? '',
  icon_image: s.icon_image ?? s.icon_url ?? '',
  show_in_posts: Boolean(s.show_in_posts),
  show_in_members: Boolean(s.show_in_members),
  show_in_navbar: Boolean(s.show_in_navbar),
  balance_visibility: s.balance_visibility || 'members',
  starting_balance: s.starting_balance ?? 0,
  max_transfer_amount: s.max_transfer_amount ?? 0,
  daily_transfer_limit: s.daily_transfer_limit ?? 0,
  enable_transfers: s.enable_transfers !== false,
  enable_shop: s.enable_shop !== false,
  enable_automation: s.enable_automation !== false,
});

export const economySettingsPayload = (form) => ({
  name_ru_one: form.name_ru_one,
  name_ru_few: form.name_ru_few,
  name_ru_many: form.name_ru_many,
  name_en_one: form.name_en_one,
  name_en_other: form.name_en_other,
  icon_mode: form.icon_mode,
  icon_position: form.icon_position,
  icon_text: form.icon_text,
  icon_image: form.icon_image,
  show_in_posts: form.show_in_posts,
  show_in_members: form.show_in_members,
  show_in_navbar: form.show_in_navbar,
  balance_visibility: form.balance_visibility,
  starting_balance: Number(form.starting_balance) || 0,
  max_transfer_amount: Number(form.max_transfer_amount) || 0,
  daily_transfer_limit: Number(form.daily_transfer_limit) || 0,
  enable_transfers: form.enable_transfers,
  enable_shop: form.enable_shop,
  enable_automation: form.enable_automation,
});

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
      await updateGlobalSettings({ [key]: next }, user?.uid);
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
