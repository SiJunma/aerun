import React from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell, BellOff, Search } from 'lucide-react';
import ForumPagination from '../common/ForumPagination';

/**
 * TopicActionsBar: Pagination bar and optional follow/unfollow button for top or bottom.
 */
export const TopicActionsBar = ({
  currentPage,
  totalPages,
  onPageChange,
  position = 'top',
  showSubscription = false,
  isSubscribed = false,
  togglingSub = false,
  onToggleSubscription = null,
  // Search-in-topic (Sprint 6): the topic id scopes /search to this thread.
  topicId = '',
  t,
}) => {
  const navigate = useNavigate();
  const handleSearchInTopic = () => {
    if (!topicId) return;
    navigate(`/search?topic_id=${encodeURIComponent(topicId)}&as=posts`);
  };
  if (position === 'top') {
    if (totalPages <= 1) return null;
    return (
      <ForumPagination
        currentPage={currentPage}
        totalPages={totalPages}
        onPageChange={onPageChange}
        className="forum-pagination-topic"
      />
    );
  }

  // Bottom position
  return (
    <div className="topic-actions-row">
      {topicId && (
        <div className="topic-actions">
          <button
            type="button"
            className="ui-btn topic-actions-subscription"
            onClick={handleSearchInTopic}
            aria-label={t?.('forum.search_in_topic') || 'Search in topic'}
          >
            <Search size={14} />
            {t?.('forum.search_in_topic') || 'Search in topic'}
          </button>
        </div>
      )}
      {showSubscription && onToggleSubscription && (
        <div
          id="topic-actions-bottom"
          className="topic-actions"
        >
          <button
            type="button"
            className={`ui-btn topic-actions-subscription ${isSubscribed ? 'is-subscribed' : ''}`}
            onClick={onToggleSubscription}
            disabled={togglingSub}
          >
            {isSubscribed ? <BellOff size={14} /> : <Bell size={14} />}
            {isSubscribed ? t?.('notifications.unfollow') || 'Unfollow' : t?.('notifications.follow') || 'Follow'}
          </button>
        </div>
      )}
      
      <nav
        id="topic-pagination-bottom"
        className="topic-pagination topic-pagination-bottom"
      >
        <ForumPagination
          currentPage={currentPage}
          totalPages={totalPages}
          onPageChange={(page) => onPageChange(page, true)}
          centered
        />
      </nav>
    </div>
  );
};

export default TopicActionsBar;
