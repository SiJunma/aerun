import React from 'react';
import Skeleton from './Skeleton';

/**
 * MembersRowSkeleton — скелетон-ветка элемента участника (MembersPage).
 *
 * Рендерит ту же оболочку и классы, что и живой участник
 * (<article class="member-item"><div class="member-user">…</div></article>),
 * контент заменён полосками. Нет id, без data-хуков, без живых ссылок.
 * Статистика репутации — только когда она включена в настройках (showRep),
 * как в живом списке.
 */
const MembersRowSkeleton = ({ showRep = true }) => (
  <article className="ui-card member-item" aria-busy="true">
    <div className="member-user">
      <div className="member-avatar-wrap">
        <Skeleton width={40} height={40} variant="circle" />
      </div>
      <div className="member-identity">
        <Skeleton width="120px" height="1rem" />
        <Skeleton width="80px" height="0.8rem" />
      </div>
    </div>
    <div className="member-stats">
      <div className="member-stat">
        <Skeleton width="48px" height="1rem" />
        <Skeleton width="40px" height="0.8rem" />
      </div>
      <div className="member-stat">
        <Skeleton width="40px" height="1rem" />
        <Skeleton width="40px" height="0.8rem" />
      </div>
      {showRep && (
        <div className="member-stat">
          <Skeleton width="40px" height="1rem" />
          <Skeleton width="40px" height="0.8rem" />
        </div>
      )}
    </div>
    <div className="member-role">
      <Skeleton width="80px" height="1.2rem" variant="badge" />
    </div>
  </article>
);

export default MembersRowSkeleton;
