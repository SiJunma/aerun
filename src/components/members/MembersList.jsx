import React from 'react';
import { Users } from 'lucide-react';
import { useI18n } from '../../contexts/I18nProvider';
import ForumEmptyState from '../common/ForumEmptyState';
import MembersRowSkeleton from '../common/MembersRowSkeleton';
import MemberItem from './MemberItem';

// MembersList — the board body (M1 extraction from MembersPage).
// Loading skeletons stay DIRECT children of the section: in cards the
// section itself is the grid, so any wrapper would stack them in one
// column. States are decided by the page; rows render through MemberItem.
const MembersList = ({
  loading,
  showSkeletons,
  users,
  isEmptyBoard,
  hasActiveFilter,
  showGamePosts,
  showReputation,
  renderMember,
  onResetFilters,
}) => {
  const { t } = useI18n();

  return (
    <section
      id="members-list"
      className="members-list"
      aria-label={t('nav.members')}
      aria-busy={loading && users.length === 0 ? true : undefined}
    >
      {showSkeletons ? (
        <>
          <MembersRowSkeleton showRep={showReputation} showGamePosts={showGamePosts} />
          <MembersRowSkeleton showRep={showReputation} showGamePosts={showGamePosts} />
          <MembersRowSkeleton showRep={showReputation} showGamePosts={showGamePosts} />
          <MembersRowSkeleton showRep={showReputation} showGamePosts={showGamePosts} />
          <MembersRowSkeleton showRep={showReputation} showGamePosts={showGamePosts} />
        </>
      ) : users.length > 0 ? (
        users.map(renderMember)
      ) : isEmptyBoard ? (
        <ForumEmptyState
          className="members-empty"
          icon={Users}
          title={hasActiveFilter ? t('forum.no_members_search') : t('forum.no_members')}
          action={hasActiveFilter ? (
            <button
              type="button"
              className="ui-btn ui-btn--outlined"
              onClick={onResetFilters}
            >
              {t('forum.reset_filters')}
            </button>
          ) : null}
        />
      ) : null}
    </section>
  );
};

export default MembersList;
