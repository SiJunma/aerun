import React from 'react';
import { useI18n } from '../../contexts/I18nProvider';

/**
 * AwardLevelGroups — holders of a leveled award grouped by level
 * (owner, 2026-12-30), shared by the profile award modal and the
 * admin holders modal. Each group header is the level as a chip plus
 * that level's own stats (holders · percent of members); the holders
 * list sits under its level. Groups with nobody in them are not
 * rendered at all, and there is no overall total — it said nothing
 * once levels split the holders. Callers build the groups:
 * [{ level, count, percent, items }] and render each holder row.
 */
const formatPercent = (value) => (
  value > 0 && value < 1 ? '<1' : String(Math.round(value || 0))
);

const AwardLevelGroups = ({ groups, renderItem, listClassName = '' }) => {
  const { t } = useI18n();
  const visible = (Array.isArray(groups) ? groups : [])
    .filter((group) => group && group.count > 0 && group.items?.length > 0);
  if (visible.length === 0) return null;
  return (
    <div className="award-level-groups">
      {visible.map((group) => (
        <section key={group.level} className="award-level-groups__group">
          <div className="award-level-groups__head">
            <span className="ui-badge ui-badge--inline ui-badge--muted">
              {t('economy.award_level_number', { level: group.level })}
            </span>
            <span className="award-level-groups__count">
              {t('economy.award_holders_level_count', {
                count: group.count,
                percent: formatPercent(group.percent),
              })}
            </span>
          </div>
          <ul className={`ui-stack ui-stack--cards award-level-groups__list${listClassName ? ` ${listClassName}` : ''}`}>
            {group.items.map((item) => renderItem(item))}
          </ul>
        </section>
      ))}
    </div>
  );
};

export default AwardLevelGroups;
