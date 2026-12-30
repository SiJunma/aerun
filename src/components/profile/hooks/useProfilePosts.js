import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../../../contexts/AuthProvider';
import { useI18n } from '../../../contexts/I18nProvider';
import { useToast } from '../../../contexts/ToastProvider';
import { fetchUserPosts } from '../../../api/forum';
import { deleteUserPosts, fetchUsersContentCounts } from '../../../api/admin';

export const POSTS_PER_PAGE = 10;

/**
 * useProfilePosts — fetches paginated user posts filtered by account or mask,
 * and handles staff bulk post purge on deleted profiles.
 */
export const useProfilePosts = ({
  uid,
  active,
  // 'posts' = all messages, 'topics' = opening posts only (the
  // profile menu splits Сообщения / Темы, owner 2026-12-29).
  kind = 'posts',
  isDeletedProfile,
  canEditAnyAccount,
  canDeleteUsers,
  viewedProfile,
  onRequestConfirm,
}) => {
  const { t } = useI18n();
  const { profile } = useAuth();
  const { showToast } = useToast();

  const [userPosts, setUserPosts] = useState([]);
  const [totalUserPosts, setTotalUserPosts] = useState(0);
  const [currentPagePosts, setCurrentPagePosts] = useState(1);
  const [loadingUserPosts, setLoadingUserPosts] = useState(false);
  const [postFilter, setPostFilterState] = useState('all');

  useEffect(() => {
    setUserPosts([]);
    setTotalUserPosts(0);
    setCurrentPagePosts(1);
    setPostFilterState('all');
  }, [uid, kind]);

  const setPostFilter = useCallback((nextFilter) => {
    setPostFilterState(nextFilter);
    setCurrentPagePosts(1);
  }, []);

  useEffect(() => {
    if (!uid || !active) return;
    if (isDeletedProfile && !canEditAnyAccount && !canDeleteUsers) return;

    let isMounted = true;
    const fetchPosts = async () => {
      setLoadingUserPosts(true);
      try {
        const result = await fetchUserPosts(uid, currentPagePosts, POSTS_PER_PAGE, kind === 'topics' ? 'topics' : postFilter);
        if (isMounted) {
          setUserPosts(result.posts || []);
          setTotalUserPosts(result.total || 0);
        }
      } catch (err) {
        console.error('[useProfilePosts] fetchUserPosts failed:', err);
      } finally {
        if (isMounted) setLoadingUserPosts(false);
      }
    };

    fetchPosts();
    return () => {
      isMounted = false;
    };
  }, [uid, active, kind, currentPagePosts, postFilter, isDeletedProfile, canEditAnyAccount, canDeleteUsers]);

  const applyPostReputationDelta = useCallback((postId, delta) => {
    setUserPosts((prev) =>
      prev.map((p) => (p.id === postId ? { ...p, reputation: (p.reputation || 0) + delta } : p))
    );
  }, []);

  const handleDeleteAllPosts = useCallback(async () => {
    let counts = null;
    try {
      const res = await fetchUsersContentCounts([uid]);
      counts = res?.items?.[0] || null;
    } catch (err) {
      console.error('[delete all posts count err]', err);
    }
    const posts = counts?.posts ?? totalUserPosts;
    const topics = counts?.topics;
    const name = viewedProfile?.nickname || '';

    const performPurge = async () => {
      try {
        const result = await deleteUserPosts(uid, profile?.uid);
        showToast(t('profile.delete_all_posts_success', { count: result?.deleted_posts ?? 0 }));
        setUserPosts([]);
        setTotalUserPosts(0);
        setCurrentPagePosts(1);
      } catch (err) {
        console.error(err);
        showToast(t('profile.delete_all_posts_error'), 'danger');
      }
    };

    if (onRequestConfirm) {
      onRequestConfirm({
        title: t('profile.delete_all_posts'),
        message:
          topics === undefined || topics === null
            ? t('profile.delete_all_posts_confirm_posts', { name, posts })
            : t('profile.delete_all_posts_confirm', { name, posts, topics }),
        confirmText: t('profile.delete_all_posts'),
        onConfirm: performPurge,
      });
    } else {
      performPurge();
    }
  }, [uid, totalUserPosts, viewedProfile?.nickname, profile?.uid, showToast, t, onRequestConfirm]);

  return {
    userPosts,
    totalUserPosts,
    currentPagePosts,
    setCurrentPagePosts,
    loadingUserPosts,
    postFilter,
    setPostFilter,
    POSTS_PER_PAGE,
    applyPostReputationDelta,
    handleDeleteAllPosts,
  };
};
