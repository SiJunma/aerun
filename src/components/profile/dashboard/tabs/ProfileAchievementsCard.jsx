import React, { useCallback, useEffect, useState } from 'react';
import { Medal } from 'lucide-react';
import { useI18n } from '../../../../contexts/I18nProvider';
import { useAuth } from '../../../../contexts/AuthProvider';
import { useToast } from '../../../../contexts/ToastProvider';
import { fetchMyAchievements, checkMyAchievements } from '../../../../api/achievements';
import { resolveField } from '../../../../utils/text';

/**
 * ProfileAchievementsCard — the owner's achievements surface: earned
 * badges, locked ones with progress to the threshold / next level, and
 * the «Проверить условия» button. There is no automatic retroactive
 * grant when the system or a definition is switched on — the button is
 * how already-earned badges are claimed, and it is idempotent. Secret
 * achievements the account has not unlocked never reach the client.
 * Gates on enableAchievements only: achievements work while the
 * economy and rewards are off.
 */
const ProfileAchievementsCard = () => {
  const { t, lang } = useI18n();
  const { settings } = useAuth();
  const { showToast } = useToast();
  const [data, setData] = useState(null);
  const [loadError, setLoadError] = useState(false);
  const [checking, setChecking] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetchMyAchievements();
      setData({ categories: res?.categories || [], items: res?.items || [] });
      setLoadError(false);
    } catch {
      setLoadError(true);
    }
  }, []);

  useEffect(() => {
    if (settings?.enableAchievements) load();
  }, [settings?.enableAchievements, load]);

  const check = async () => {
    if (checking) return;
    setChecking(true);
    try {
      const res = await checkMyAchievements();
      const unlocked = res?.unlocked || [];
      if (unlocked.length === 0) {
        showToast(t('achievements.check_none'), 'success');
      } else {
        const names = unlocked
          .map((u) => resolveField(u.title, lang) || u.def_id)
          .join(', ');
        showToast(
          t('achievements.check_unlocked', { count: unlocked.length, names }),
          'success',
        );
      }
      await load();
    } catch (err) {
      showToast(err?.message || t('achievements.check_error'), 'danger');
    } finally {
      setChecking(false);
    }
  };

  if (!settings?.enableAchievements) return null;

  const levelDefOf = (item) => (item.def?.levels || [])
    .find((level) => level.level === item.current_level);
  const titleOf = (item) => resolveField(levelDefOf(item)?.title, lang)
    || resolveField(item.def?.title, lang)
    || item.def?.id
    || '';
  const iconOf = (item) => levelDefOf(item)?.icon || item.def?.icon || '';

  const renderItem = (item) => {
    const earned = (item.unlocked || []).length > 0;
    const showProgress = !item.maxed
      && item.progress_target !== null
      && item.progress_target !== undefined;
    return (
      <li key={item.def?.id} data-achievement-badge="" className="ui-stack ui-stack--xs">
        <span>
          {item.def?.image_url ? (
            <img
              className="achievements-badge__image"
              src={item.def.image_url}
              alt=""
              aria-hidden="true"
            />
          ) : (iconOf(item) ? `${iconOf(item)} ` : '')}
          {titleOf(item)}
          {item.def?.mode === 'levels' && item.current_level > 0
            ? ` · ${t('achievements.level', { level: item.current_level })}`
            : ''}
          {item.maxed
            ? ` · ${t('achievements.maxed')}`
            : earned
              ? ` · ${t('achievements.earned')}`
              : ` · ${t('achievements.locked')}`}
        </span>
        {resolveField(item.def?.description, lang) && (
          <span className="ui-muted">{resolveField(item.def.description, lang)}</span>
        )}
        {showProgress && (
          <>
            <span className="ui-muted">
              {t('achievements.progress', {
                current: item.progress_current ?? 0,
                target: item.progress_target,
              })}
            </span>
            <progress
              className="achievements-progress"
              value={Math.min(item.progress_current ?? 0, item.progress_target)}
              max={item.progress_target}
              aria-label={t('achievements.progress', {
                current: item.progress_current ?? 0,
                target: item.progress_target,
              })}
            />
          </>
        )}
      </li>
    );
  };

  const categories = [...(data?.categories || [])]
    .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
  const items = data?.items || [];
  const grouped = categories
    .map((category) => ({
      category,
      items: items.filter((item) => item.def?.category_id === category.id),
    }))
    .filter((group) => group.items.length > 0);
  const uncategorized = items.filter(
    (item) => !categories.some((category) => category.id === item.def?.category_id),
  );

  return (
    <section className="ui-card ui-card--spacing" aria-label={t('achievements.title')}>
      <div className="ui-card__body ui-form">
        <h3 className="ui-title">
          <Medal size={18} aria-hidden="true" /> {t('achievements.title')}
        </h3>
        <div className="ui-form__hint">{t('achievements.check_hint')}</div>
        <div className="ui-actions">
          <button
            type="button"
            className="ui-btn ui-btn--primary ui-btn--sm"
            disabled={checking}
            onClick={check}
          >
            {t('achievements.check_btn')}
          </button>
        </div>
        {loadError ? (
          <>
            <p className="ui-notice ui-notice--warning">{t('achievements.load_error')}</p>
            <div className="ui-actions">
              <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" onClick={load}>
                {t('achievements.retry')}
              </button>
            </div>
          </>
        ) : !data ? (
          <p className="ui-muted">{t('achievements.loading')}</p>
        ) : items.length === 0 ? (
          <p className="ui-muted">{t('achievements.empty')}</p>
        ) : (
          <>
            {grouped.map(({ category, items: groupItems }) => (
              <div className="ui-stack" key={category.id}>
                <h4 className="ui-subtitle">
                  {resolveField(category.title, lang) || category.slug}
                </h4>
                <ul className="ui-stack economy-admin__list">
                  {groupItems.map(renderItem)}
                </ul>
              </div>
            ))}
            {uncategorized.length > 0 && (
              <ul className="ui-stack economy-admin__list">
                {uncategorized.map(renderItem)}
              </ul>
            )}
          </>
        )}
      </div>
    </section>
  );
};

export default ProfileAchievementsCard;
