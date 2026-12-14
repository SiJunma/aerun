import { useCallback } from 'react';

/**
 * useTopicDmAndNavigation: Custom hook for DM navigation and page change handlers.
 *
 * Encapsulates: handleOpenDm, onPageChange
 */
export const useTopicDmAndNavigation = ({
  navigate,
  searchParams,
  setSearchParams,
  user,
}) => {
  const handleOpenDm = useCallback((targetUid) => {
    if (!targetUid || targetUid === user?.uid) return;
    navigate(`/messages/${targetUid}`);
  }, [navigate, user]);

  const onPageChange = useCallback((page, shouldScrollTop = false) => {
    const next = new URLSearchParams(searchParams);
    next.set('page', String(page));
    next.delete('goLast');
    setSearchParams(next, { replace: true });
    if (shouldScrollTop) {
      // Instant, never smooth: the smooth scroll animated against the page
      // swap — the posts section remounts through skeletons while the new
      // page loads, so the document height collapses and grows back under
      // the running animation and the viewport visibly jumps down before
      // coming back up. An instant jump has no animation to race.
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
  }, [searchParams, setSearchParams]);

  return {
    handleOpenDm,
    onPageChange,
  };
};

export default useTopicDmAndNavigation;