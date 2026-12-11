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
 * ссылок. Статы повторяют живую карточку один в один и в том же порядке:
 * посты, игровые посты (только при showGamePosts), темы, репутация
 * (только при showRep; она же управляет meta-строкой роли) — иначе в
 * сетке 2×2 у скелетона не хватает плитки против живой карточки.
 */
const MembersRowSkeleton = ({ showRep = true, showGamePosts = false }) => (
  <article className="ui-card member-item" aria-busy="true">
    <div className="member-user">
      <div className="member-avatar-wrap">
        {/* No width/height props on purpose: the Skeleton paints them as
            inline styles, which beat members.css outright, so the cards
            48px pin (.members-skeleton-avatar) could never apply. The
            size lives in members.css now (40px list / 48px cards). */}
        <Skeleton variant="circle" className="members-skeleton-avatar" />
      </div>
      {/* Block strips, like the live .member-name/.member-title: the shared
          .skeleton is inline-block, so without this the name and title
          strips sit side by side on one line instead of stacked. */}
      <div className="member-identity">
        <Skeleton width="120px" height="1.05rem" className="members-skeleton-identity__name" />
        <Skeleton width="80px" height="0.875rem" className="members-skeleton-identity__title" />
      </div>
    </div>
    <div className="member-stats">
      <div className="member-stat">
        <Skeleton width="48px" height="1.05rem" className="members-skeleton-stat__value" />
        <Skeleton width="40px" height="0.875rem" className="members-skeleton-stat__label" />
      </div>
      {showGamePosts && (
        <div className="member-stat">
          <Skeleton width="40px" height="1.05rem" className="members-skeleton-stat__value" />
          <Skeleton width="48px" height="0.875rem" className="members-skeleton-stat__label" />
        </div>
      )}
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
      <div className="member-meta-row member-meta-row--date">
        <Skeleton width="64px" height="1rem" className="members-skeleton-meta__label" />
        <Skeleton width="96px" height="1rem" className="members-skeleton-meta__value" />
      </div>
      <div className="member-meta-row member-meta-row--date">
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
    {/* LIST header row's right cell (owner mockup): the role badge strip,
        mirroring the live .member-role node; hidden in cards. */}
    <div className="member-role">
      <Skeleton width="72px" height="1.35rem" variant="badge" className="members-skeleton-role" />
    </div>
    <div className="member-divider" aria-hidden="true" />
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
