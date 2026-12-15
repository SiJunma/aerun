import React, { useCallback } from 'react';
import ForumCharacterBadge from '../../components/common/ForumCharacterBadge';
import ForumRoleBadge from '../../components/common/ForumRoleBadge';
import { buildPostQuoteText } from '../../utils/quote';

/**
 * useTopicPostAuth: Custom hook for author-related helpers and post quoting.
 */
export const useTopicPostAuth = ({
  topicId,
  currentUser,
  profile,
  characters,
  authorStats,
  isUserOnline,
  hasPermission,
  PERMISSIONS,
  setReplyContent,
  _replyRef,
  _scrollToReply,
  setReplyPlacement,
  _lang,
}) => {
  const getLiveAuthorDisplayName = useCallback((post) => {
    if (!post) return '';
    if (post.author?.user_id === currentUser?.uid) {
      if (post.author?.is_character) {
        const char = characters.find((c) => c.id === post.author?.character_id || c.name === post.author?.display_name);
        return char?.name || post.author?.display_name;
      }
      return profile?.nickname || post.author?.display_name;
    }
    if (post.author?.is_character) return post.author?.display_name;
    return authorStats[post.author?.user_id]?.nickname || post.author?.display_name;
  }, [currentUser, profile, characters, authorStats]);

  /** Возвращает ник реального владельца аккаунта (а не имя маски) для тултипа бейджа персонажа. */
  const getLivePlayerOwnerName = useCallback((post) => {
    if (!post) return '';
    // 1. Прямое поле от бэкенда при маскировании (сервер пишет owner_name в AuthorRef DTO)
    if (post.author?.owner_name) return post.author.owner_name;
    // 2. Автор — учётная запись без маски: nickname / display_name аккаунта
    if (post.author?.user_id && post.author?.display_name && !post.author?.is_character) {
      return post.author.display_name;
    }
    return '';
  }, []);

  const getLiveAuthorStatus = useCallback((post) => {
    if (!post) return '';
    // The posts payload carries the resolved status in the AuthorRef DTO
    // (the backend bakes it at read time from the same character/account
    // record the old per-character fetch read) — so the card renders its
    // final height on first paint and no separate mask request is needed.
    return post.author?.status_line || '';
  }, []);
  const getLiveAuthorSignature = useCallback((post) => {
    if (!post) return '';
    // Same as the status above: the DTO carries the resolved signature.
    return post.author?.signature || '';
  }, []);

  const isAuthorOnline = useCallback((post) => {
    if (!post?.author?.user_id) return false;
    if (post.author?.user_id === currentUser?.uid) return true;
    return isUserOnline(post.author?.user_id);
  }, [currentUser, isUserOnline]);

  const getRoleBadge = useCallback((post, extraClass = '') => {
    if (post.author?.is_character) {
      return (
        <div className={`${extraClass} post-author__role-wrapper`}>
          <ForumCharacterBadge ownerName={getLivePlayerOwnerName(post)} />
        </div>
      );
    }
    if (!post.author?.user_id) {
      return <ForumRoleBadge roleId="guest" className={extraClass} />;
    }
    const authorData = post.author?.user_id === currentUser?.uid ? profile : authorStats[post.author?.user_id];
    if (authorData === undefined) {
      // No hydrated stats row yet (e.g. the pinned first post on later
      // pages before its author was hydrated) — but the server DTO already
      // carries the resolved role, so badge from it instead of sticking
      // on the skeleton forever. Deleted flags ride the DTO too.
      if (post.author?.role) {
        return (
          <ForumRoleBadge
            roleId={post.author.role}
            isDeleted={post.author?.deleted === true}
            className={extraClass}
          />
        );
      }
      return <div className={`skeleton skeleton-badge ${extraClass}`}></div>;
    }
    return (
      <ForumRoleBadge
        // the server AuthorRef DTO carries no role; the badge resolves from the
        // authorStats row (or the viewer's own profile) only.
        roleId={authorData?.role}
        status={authorData?.status}
        userEmail={authorData?.email}
        isDeleted={authorData === null || post.author?.deleted === true || post.author?.deleted === true}
        className={extraClass}
      />
    );
  }, [currentUser, profile, authorStats, getLivePlayerOwnerName]);

  const canDeletePost = useCallback((post) => {
    if (!currentUser || !post) return false;
    if (post.is_draft) return true;
    const authorId = post.author?.user_id || post.author?.user_id;
    if (authorId === currentUser.uid) {
      return hasPermission(PERMISSIONS.DELETE_SELF_POST);
    }
    return hasPermission(PERMISSIONS.DELETE_OTHERS_POSTS);
  }, [currentUser, hasPermission, PERMISSIONS]);

  const canEditPost = useCallback((post) => {
    if (!currentUser || !post) return false;
    if (post.is_draft) return true;
    const authorId = post.author?.user_id || post.author?.user_id;
    if (authorId === currentUser.uid) return true;
    return hasPermission(PERMISSIONS.EDIT_OTHERS_POSTS);
  }, [currentUser, hasPermission, PERMISSIONS]);

  const handleQuote = useCallback((post) => {
    const author = getLiveAuthorDisplayName(post) || post.author?.display_name || 'User';
    const quote = buildPostQuoteText({ post, topicId, authorName: author });

    setReplyContent((prev) => {
      const separator = prev.trim() && !prev.endsWith('\n') ? '\n' : '';
      return prev + separator + quote;
    });
    window.getSelection().removeAllRanges();
    // Activate inline mode under the quoted post instead of scrolling to bottom
    if (setReplyPlacement) {
      setReplyPlacement({
        mode: 'inline',
        targetPostId: post.id,
        isCollapsed: false,
      });
    }
  }, [getLiveAuthorDisplayName, setReplyContent, setReplyPlacement, topicId]);

  const handleQuoteAuthor = useCallback((authorName, postId) => {
    if (!authorName) return;
    setReplyContent((prev) => {
      const separator = prev.trim() && !prev.endsWith('\n') ? '\n' : '';
      return `${prev}${separator}[b]${authorName}[/b], `;
    });
    // Same triggers as quoting: move the form inline under the author's post
    // (the placement effect scrolls it into view). Without this the mention
    // lands in a form the reader never sees move.
    if (postId && setReplyPlacement) {
      setReplyPlacement({
        mode: 'inline',
        targetPostId: postId,
        isCollapsed: false,
      });
    }
  }, [setReplyContent, setReplyPlacement]);

  return {
    getLiveAuthorDisplayName,
    getLivePlayerOwnerName,
    getLiveAuthorStatus,
    getLiveAuthorSignature,
    isAuthorOnline,
    getRoleBadge,
    canDeletePost,
    canEditPost,
    handleQuote,
    handleQuoteAuthor,
  };
};

export default useTopicPostAuth;
