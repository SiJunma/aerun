import React, { useEffect, useState } from 'react';
import ForumModal from '../common/ForumModal';
import { CustomSelect } from '../common/CustomSelect';
import { useToast } from '../../contexts/ToastProvider';
import { useI18n } from '../../contexts/I18nProvider';
import { adminGrantAward, fetchAwardDefs, grantPostAward } from '../../api/economy';
import { resolveField } from '../../utils/text';

/**
 * EconomyAwardModal — manual award (§9): pick a definition, optional
 * reason (owner, 2026-12-29); leveled awards also pick the rung
 * here, like the admin grant form (owner, 2026-12-30). Two doors: from the post menu (postId, recipient = post author,
 * §15.8 п.5) and from the profile header (userId, §4). Recipient is
 * always the account, never a mask (§1). The server re-validates.
 */
const EconomyAwardModal = ({ show, onHide, postId = '', userId = '', userLabel = '', onDone }) => {
  const { t, lang } = useI18n();
  const { showToast } = useToast();
  const [defs, setDefs] = useState([]);
  const [awardDefId, setAwardDefId] = useState('');
  const [level, setLevel] = useState(1);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!show) return;
    fetchAwardDefs()
      .then((res) => {
        const items = res?.items || [];
        setDefs(items);
        setAwardDefId(items[0]?.id || '');
        setLevel(1);
      })
      .catch(() => setDefs([]));
  }, [show]);

  if (!show) return null;
  const selectedDef = defs.find((d) => d.id === awardDefId) || null;
  const canSubmit = Boolean(awardDefId) && !saving;

  const submit = async () => {
    if (!canSubmit) return;
    setSaving(true);
    try {
      // Leveled awards grant the chosen rung (default 1, the root);
      // anything else keeps level 0 = automatic (+1 on repeat).
      const grantLevel = selectedDef?.leveled ? level : 0;
      if (postId) {
        await grantPostAward({ postId, awardDefId, reason: reason.trim(), level: grantLevel });
      } else {
        await adminGrantAward({ userId, awardDefId, reason: reason.trim(), level: grantLevel });
      }
      showToast(t('economy.award_granted'), 'success');
      onDone?.();
      onHide?.();
    } catch (err) {
      showToast(err?.message || t('economy.award_grant_error'), 'danger');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ForumModal show={show} onHide={onHide} title={t('economy.awards_grant_btn')} data-testid="economy-award-modal">
      <form className="ui-form" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        {userLabel && <p className="ui-muted">{userLabel}</p>}
        <div className="ui-form__group">
          <label className="ui-form__label" htmlFor="economy-award-def">{t('economy.awards_title')}</label>
          <CustomSelect
            id="economy-award-def"
            value={awardDefId}
            onChange={(next) => { setAwardDefId(next); setLevel(1); }}
            ariaLabel={t('economy.awards_title')}
            disabled={defs.length === 0}
            options={defs.map((d) => ({
              value: d.id,
              label: resolveField(d.title, lang) || d.id,
            }))}
          />
        </div>
        {selectedDef?.leveled && (
          <div className="ui-form__group">
            <label className="ui-form__label" htmlFor="economy-award-level">{t('admin.economy_settings.award_grant_level')}</label>
            <CustomSelect
              id="economy-award-level"
              value={String(level || 1)}
              onChange={(next) => setLevel(Number(next) || 1)}
              ariaLabel={t('admin.economy_settings.award_grant_level')}
              options={[
                { value: '1', label: resolveField(selectedDef.title, lang) || t('admin.achievements.level_number', { level: 1 }) },
                ...[...(selectedDef.levels || [])]
                  .filter((lv) => (lv.level || 0) >= 2)
                  .sort((a, b) => (a.level || 0) - (b.level || 0))
                  .map((lv) => ({
                    value: String(lv.level),
                    label: resolveField(lv.title, lang) || t('admin.achievements.level_number', { level: lv.level }),
                  })),
              ]}
            />
          </div>
        )}
        <div className="ui-form__group">
          <label className="ui-form__label" htmlFor="economy-award-reason">{t('admin.economy_settings.award_reason')}</label>
          <textarea
            id="economy-award-reason"
            className="ui-form__textarea"
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={t('economy.grant_reason_placeholder')}
          />
          <p className="ui-form__hint">{t('admin.categories.desc_html_hint')}</p>
        </div>
        <div className="ui-actions">
          <button type="button" className="ui-btn ui-btn--secondary" onClick={onHide} disabled={saving}>
            {t('common.cancel')}
          </button>
          <button type="submit" className="ui-btn ui-btn--primary" disabled={!canSubmit}>
            {saving ? t('economy.saving', 'Saving…') : t('economy.awards_grant_btn')}
          </button>
        </div>
      </form>
    </ForumModal>
  );
};

export default EconomyAwardModal;
