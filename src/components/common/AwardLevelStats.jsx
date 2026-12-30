import React from 'react';
import { useI18n } from '../../contexts/I18nProvider';

/**
 * AwardLevelStats — per-level holders breakdown for a leveled award
 * (owner, 2026-12-30), shared by the profile award modal and the
 * admin holders modal: one row per level, «Уровень N» left, holders
 * at that level + percent of members right. Rows come from the
 * server's level_stats (root and defined rungs included, zero rows
 * kept), so the counts sum to the total holders line above them.
 * Renders nothing for a non-leveled award (empty level_stats).
 */
const formatPercent = (value) => (
  value > 0 && value < 1 ? '<1' : String(Math.round(value || 0))
);

const AwardLevelStats = ({ stats, className = '' }) => {
  const { t } = useI18n();
  if (!Array.isArray(stats) || stats.length === 0) return null;
  return (
    <ul className={`award-level-stats${className ? ` ${className}` : ''}`}>
      {stats.map((row) => (
        <li key={row.level} className="award-level-stats__row">
          <span>{t('economy.award_level_number', { level: row.level })}</span>
          <span className="award-level-stats__count">
            {t('economy.award_holders_level_count', {
              count: row.count,
              percent: formatPercent(row.percent),
            })}
          </span>
        </li>
      ))}
    </ul>
  );
};

export default AwardLevelStats;
