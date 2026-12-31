import React, { useEffect, useState } from 'react';
import ForumModal from '../common/ForumModal';
import { CustomSelect } from '../common/CustomSelect';
import { useToast } from '../../contexts/ToastProvider';
import { useI18n } from '../../contexts/I18nProvider';
import { adminGrantAward, fetchAwardDefs, fetchUserAwards, grantPostAward } from '../../api/economy';
import { resolveField } from '../../utils/text';

/**
 * EconomyAwardModal — manual award (§9): pick a definition, optional
 * reason (owner, 2026-12-29); leveled awards also pick the rung
 * here, like the admin grant form (owner, 2026-12-30). Two doors: from the post menu (postId, recipient = post author,
 * §15.8 п.5) and from the profile header (userId, §4). Recipient is
 * always the account, never a mask (§1). A one-time award the
 * recipient already holds is disabled in the picker (owner,
 * 2026-12-31) — repeatable and leveled awards stay selectable, their
 * re-grant is the counter/rung move. The server re-validates and
 * conflicts on a manual re-grant regardless.
 */
const EconomyAwardModal = ({ show, onHide, postId = '', userId = '', userLabel = '', onDone }) => {
  const { t, lang } = useI18n();
  const { showToast } = useToast();
  const [defs, setDefs] = useState([]);
  const [heldDefIds, setHeldDefIds] = useState(() => new Set());
  const [awardDefId, setAwardDefId] = useState('');
  const [level, setLevel] = useState(1);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!show) return;
    let alive = true;
    Promise.all([
      fetchAwardDefs(),
      // The recipient's current awards decide which one-time
      // definitions are already presented. A failed read leaves the
      // picker open — the server conflict is the backstop.
      userId ? fetchUserAwards(userId).catch(() => null) : Promise.resolve(null),
    ])
      .then(([defsRes, heldRes]) => {
        if (!alive) return;
        const items = defsRes?.items || [];
        const held = new Set((heldRes?.items || []).map((item) => item.award_def_id).filter(Boolean));
        setDefs(items);
        setHeldDefIds(held);
        const firstSelectable = items.find((d) => d.repeatable || d.leveled || !held.has(d.id));
        setAwardDefId(firstSelectable?.id || '');
        setLevel(1);
      })
      .catch(() => { if (alive) setDefs([]); });
    return () => { alive = false; };
  }, [show, userId]);

  if (!show) return null;
  const isAlreadyGranted = (d) => Boolean(d) && !d.repeatable && !d.leveled && heldDefIds.has(d.id);
  const selectedDef = defs.find((d) => d.id === awardDefId) || null;
  const canSubmit = Boolean(awardDefId) && !isAlreadyGranted(selectedDef) && !saving;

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
            options={defs.map((d) => {
              const alreadyGranted = isAlreadyGranted(d);
              const title = resolveField(d.title, lang) || d.id;
              return {
                value: d.id,
                label: alreadyGranted ? `${title} — ${t('economy.award_already_granted')}` : title,
                disabled: alreadyGranted,
              };
            })}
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
            placeholder={t('economy.award_reason_placeholder')}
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
