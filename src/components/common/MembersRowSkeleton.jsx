import React from 'react';
import Skeleton from './Skeleton';

/**
 * MembersRowSkeleton — скелетон-ветка элемента участника (MembersPage).
 *
 * Рендерит ту же оболочку и классы, что и живой участник
 * (<article class="member-item">…</article>), контент заменён полосками.
 * Узлы повторяют живой DOM один в один — в карточках meta-строки, в списке
 * даты колонками грида, — поэтому скелетон занимает те же ячейки, что и
 * настоящий участник, в обоих лейаутах. Нет id, без data-хуков, без живых
 * ссылок. Статистика репутации — только когда она включена в настройках
 * (showRep), как в живом списке: и в статах, и в meta-строке роли.
 */
const MembersRowSkeleton = ({ showRep = true }) => (
  <article className="ui-card member-item" aria-busy="true">
    <div className="member-user">
      <div className="member-avatar-wrap">
        {/* 40px in the list rows; the cards layout pins 48px in members.css
            (.members-skeleton-avatar), where the live avatar is 48px. */}
        <Skeleton width={40} height={40} variant="circle" className="members-skeleton-avatar" />
      </div>
      <div className="member-identity">
        <Skeleton width="120px" height="1rem" />
        <Skeleton width="80px" height="0.8rem" />
      </div>
    </div>
    <div className="member-stats">
      <div className="member-stat">
        <Skeleton width="48px" height="1.05rem" className="members-skeleton-stat__value" />
        <Skeleton width="40px" height="0.875rem" className="members-skeleton-stat__label" />
      </div>
      <div className="member-stat">
        <Skeleton width="40px" height="1.05rem" className="members-skeleton-stat__value" />
        <Skeleton width="40px" height="0.875rem" className="members-skeleton-stat__label" />
      </div>
      {showRep && (
        <div className="member-stat">
          <Skeleton width="40px" height="1.05rem" className="members-skeleton-stat__value" />
          <Skeleton width="40px" height="0.875rem" className="members-skeleton-stat__label" />
        </div>
      )}
    </div>
    {/* Cards layout's own dates/role block: three label/value rows. The role
        row mirrors the live card, which renders it only when reputation is
        enabled (the .member-meta-rows block in renderMember). */}
    <div className="member-meta-rows">
      {showRep && (
        <div className="member-meta-row">
          <Skeleton width="64px" height="1rem" className="members-skeleton-meta__label" />
          <Skeleton width="80px" height="1.2rem" variant="badge" className="members-skeleton-meta__value" />
        </div>
      )}
      <div className="member-meta-row">
        <Skeleton width="64px" height="1rem" className="members-skeleton-meta__label" />
        <Skeleton width="96px" height="1rem" className="members-skeleton-meta__value" />
      </div>
      <div className="member-meta-row">
        <Skeleton width="64px" height="1rem" className="members-skeleton-meta__label" />
        <Skeleton width="110px" height="1rem" className="members-skeleton-meta__value" />
      </div>
    </div>
    {/* List layout's date columns (display:contents inside the row grid):
        the skeleton lands in the same fixed tracks as the live row. */}
    <div className="member-dates">
      <div className="member-registered">
        <Skeleton width="56px" height="0.875rem" />
        <Skeleton width="96px" height="1rem" />
      </div>
      <div className="member-last-visit">
        <Skeleton width="64px" height="0.875rem" />
        <Skeleton width="110px" height="1rem" />
      </div>
    </div>
    <div className="member-role">
      <Skeleton width="80px" height="1.2rem" variant="badge" />
    </div>
    {/* The live card's footer actions (cards only; the list hides them).
        Present so the skeleton card ends where the real one ends —
        margin-top:auto in the cards flex column pins them to the bottom
        either way, but without the node the skeleton is one button-row
        shorter than the card it stands in for. */}
    <div className="member-actions">
      <Skeleton width="100%" height="2.25rem" className="members-skeleton-action" />
      <Skeleton width="100%" height="2.25rem" className="members-skeleton-action" />
    </div>
  </article>
);

export default MembersRowSkeleton;
