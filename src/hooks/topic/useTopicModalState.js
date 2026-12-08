import { useCallback, useState } from 'react';
import { voteOnPost, updateReputationComment } from '../../api/reputation';
import { updateTopic } from '../../api/forum';

/**
 * useTopicModalState: Custom hook for managing all modal state and handlers.
 *
 * Encapsulates: modalState, setModalState, handleStartEdit, handleCancelEdit,
 * handleSaveEdit, handleConfirmDeletePost, handleConfirmDeleteTopic,
 * handleConfirmMoveTopic, handleConfirmMovePosts, handleOpenRepVote,
 * handleConfirmRepVote, handleShowVoters, handleShowVoteInfo,
 * handleUpdateRepComment
 */
export const useTopicModalState = ({
  topicId,
  topic,
  currentUser,
  profile,
  myVotes,
  setMyVotes,
  recordActivity,
  t,
  showToast,
  posts,
  setPosts,
  setAuthorStats,
  setPinnedFirstPost,
  currentPage,
  ITEMS_PER_PAGE,
  pinnedFirstPost,
  isTopicFirstPost,
  buildAuthorDTO,
  mutationEditPost,
  setTopic,
  deleteTopics,
  moveTopics,
  movePosts,
  navigate,
  isMountedRef,
  loadPosts,
  scheduleForumStateRefresh,
  enableReactions = true,
  isStaffMember = false,
  effectiveMinChars = 0,
  effectiveMaxChars,
}) => {
  const [modalState, setModalState] = useState({
    deletingPost: null,
    showDeleteTopicModal: false,
    showMoveModal: false,
    showMovePostsModal: false,
    showRepModal: false,
    repTargetPost: null,
    repTargetPostNumber: null,
    repValue: 1,
    repComment: '',
    showVoteInfoModal: false,
    selectedVote: null,
    isEditingRepComment: false,
    editingRepComment: '',
    savingRepComment: false,
    showPostVotersModal: false,
    selectedPostForVoters: null,
    editingPostId: null,
    editContent: '',
    editCharacterId: '',
    editTopicTitle: '',
    editTopicDescription: '',
    editPinFirstPost: false,
    savingEdit: false,
  });
  const [savingDisplaySettings, setSavingDisplaySettings] = useState(false);
  const [savingSpecialSettings, setSavingSpecialSettings] = useState(false);

  const handleStartEdit = useCallback((post, isFirst = false) => {
    setModalState((prev) => ({
      ...prev,
      editingPostId: post.id,
      editContent: post.content || '',
      editCharacterId: post.author?.character_id || '',
      ...(isFirst && {
        editTopicTitle: topic?.title || '',
        editTopicDescription: topic?.description || '',
        // The DTO field is first_post_pinned (the in-topic pin of the opening
        // post) — `pinned` is the topic's own category pin, and `is_pinned`
        // does not exist on the wire.
        editPinFirstPost: !!topic?.first_post_pinned,
      }),
    }));
  }, [setModalState, topic]);

  const handleCancelEdit = useCallback(() => {
    setModalState((prev) => ({
      ...prev,
      editingPostId: null,
      editContent: '',
      editCharacterId: '',
    }));
  }, [setModalState]);

  const handleSaveEdit = useCallback(async (postId) => {
    if (modalState.savingEdit) return;
    const trimmedContent = modalState.editContent.trim();
    if (!trimmedContent) {
      showToast(t('forum.enter_post_content'), 'danger');
      return;
    }
    const post = posts.find((p) => p.id === postId) || (pinnedFirstPost?.id === postId ? pinnedFirstPost : null);
    const isPinnedCard = Boolean(pinnedFirstPost && pinnedFirstPost.id === postId);
    const isFirst = isPinnedCard || isTopicFirstPost({ id: postId }, posts, currentPage, ITEMS_PER_PAGE);
    if (!isFirst && !isStaffMember) {
      if (effectiveMinChars > 0 && trimmedContent.length < effectiveMinChars) {
        showToast(t('forum.post_too_short', { min: effectiveMinChars }), 'danger');
        return;
      }
      if (effectiveMaxChars && trimmedContent.length > effectiveMaxChars) {
        showToast(t('forum.post_too_long', { max: effectiveMaxChars }), 'danger');
        return;
      }
    }
    setModalState((prev) => ({ ...prev, savingEdit: true }));
    try {
      const updated = await mutationEditPost({
        postId,
        content: trimmedContent,
        characterId: topic?.forbid_mask_posts ? undefined : modalState.editCharacterId,
        existingRolls: post?.rolls || {},
      });

      // Identity preservation: an edit rewrites CONTENT, never authorship.
      // buildAuthorDTO resolves from the CURRENT session (user/profile/
      // characters), so it is only valid when the edited post belongs to
      // the current user. For guest posts and moderated edits of other
      // members' posts the stored identity must survive — the server never
      // touches authorship on edit and answers with the authoritative DTO.
      const isOwnAccountPost = Boolean(currentUser?.uid) && post?.author?.user_id === currentUser.uid;
      const serverAuthor = updated?.author || null;
      const localAuthorDTO = isOwnAccountPost ? buildAuthorDTO(modalState.editCharacterId) : null;
      const nextAuthor = (prevAuthor) => ({
        ...prevAuthor,
        ...(serverAuthor || {}),
        ...(localAuthorDTO || {}),
      });
      const identityFields = isOwnAccountPost
        ? {
            author_character_id: modalState.editCharacterId || null,
            is_character: Boolean(modalState.editCharacterId),
          }
        : {};

      setPosts((prev) => prev.map((p) => {
        if (p.id !== postId) return p;
        return {
          ...p,
          ...updated,
          content: updated?.content,
          edited_at: new Date().toISOString(),
          ...identityFields,
          author: nextAuthor(p.author),
        };
      }));

      if (pinnedFirstPost && pinnedFirstPost.id === postId) {
        setPinnedFirstPost((prev) => (prev ? {
          ...prev,
          ...updated,
          content: updated?.content,
          edited_at: new Date().toISOString(),
          ...identityFields,
          author: nextAuthor(prev.author),
        } : prev));
      }

      // The first post is edited from TWO places: page 1's first card (it
      // lives in `posts` there) and the pinned card on page 2+ (it lives in
      // `pinnedFirstPost`, NOT in `posts`). isTopicFirstPost answers "is this
      // page-1 index 0" by design — it exists to keep a page-2 REPLY from
      // being mistaken for the whole-topic first post — so it alone returned
      // false for the pinned-card edit, and the save silently dropped the
      // topic fields (title/description/pin) on pages 2+.
      if (isFirst && topic) {
        const topicUpdates = {};
        if (modalState.editTopicTitle) topicUpdates.title = modalState.editTopicTitle;
        if (modalState.editTopicDescription !== undefined) topicUpdates.description = modalState.editTopicDescription;

        if (Object.keys(topicUpdates).length > 0) {
          await updateTopic(topicId, topicUpdates, currentUser?.uid);
          setTopic((prev) => (prev ? { ...prev, ...topicUpdates } : prev));
          scheduleForumStateRefresh?.();
        }
      }

      setModalState((prev) => ({ ...prev, editingPostId: null, editContent: '', editCharacterId: '' }));
      showToast(t('forum.post_updated'), 'success');

      setTimeout(() => {
        const el = document.getElementById(`post-${postId}`);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'start' });
          el.classList.add('highlight-target-post');
          setTimeout(() => el.classList.remove('highlight-target-post'), 1000);
        }
      }, 100);
    } catch (err) {
      console.error('[update post error]', err);
      showToast(err?.message || t('forum.edit_post_error'), 'danger');
    } finally {
      if (isMountedRef.current) setModalState((prev) => ({ ...prev, savingEdit: false }));
    }
  }, [topicId, currentUser, showToast, posts, pinnedFirstPost, currentPage, ITEMS_PER_PAGE, isTopicFirstPost, buildAuthorDTO, mutationEditPost, setPosts, setPinnedFirstPost, setTopic, topic, isMountedRef, modalState, scheduleForumStateRefresh, isStaffMember, effectiveMinChars, effectiveMaxChars, t]);


  const handleConfirmDeleteTopic = async () => {
    if (!topic || !modalState.showDeleteTopicModal) return;
    try {
      await deleteTopics([topicId], currentUser?.uid);
      // The category index (topics_count/posts_count/last_post_*) is a
      // client-cached projection — without this refresh the deleted topic
      // keeps rendering in the category's Last Post column until the next
      // unrelated refresh cycle.
      scheduleForumStateRefresh?.();
      navigate(`/category/${topic.category?.id || topic.category_id}`);
    } catch (err) {
      console.error('[delete topic error]', err);
      showToast(t('forum.delete_topic_error'), 'danger');
    }
  };

  const handleConfirmMoveTopic = async (targetCategoryId) => {
    if (!targetCategoryId) return;
    try {
      await moveTopics([topicId], targetCategoryId, currentUser?.uid);
      // Same stale-projection surface as the delete: the moved topic must
      // leave the old category's Last Post and appear in the new one.
      scheduleForumStateRefresh?.();
      navigate(`/category/${targetCategoryId}`);
    } catch (err) {
      console.error('[move topic error]', err);
      showToast(t('forum.move_topic_error'), 'danger');
    }
  };

  // Parameter order matches MovePostsModal.onConfirm: (postIds, targetTopicId).
  // The swapped order once sent the TOPIC id as post_ids and the post-id
  // array as target_topic_id — a validation 400 on every move.
  // Parameter order matches MovePostsModal.onConfirm: (postIds, targetTopicId).
  // The swapped order once sent the TOPIC id as post_ids and the post-id
  // array as target_topic_id — a validation 400 on every move.
  const handleConfirmMovePosts = async (postIds, targetTopicId) => {
    if (!targetTopicId || !Array.isArray(postIds) || postIds.length === 0) return;
    try {
      // Moving the topic's opening post does NOT delete the topic (owner
      // ruling 2026-11-01): the server re-files the opener onto the next
      // earliest post and the page reloads in place. The page leaves only
      // when the move takes EVERY visible post — an emptied topic has no
      // content left to show.
      const topicNowEmpty = (topic?.posts_count || 0) - postIds.length <= 0;
      const categoryId = topic?.category_id;
      const movedCount = postIds.length;
  
      await movePosts(postIds, topicId, targetTopicId, currentUser?.uid);
      scheduleForumStateRefresh?.();
      showToast(t('forum.posts_moved'), 'success');
  
      if (topicNowEmpty) {
        if (categoryId) {
          navigate(`/category/${categoryId}`);
        } else {
          navigate('/');
        }
        return;
      }
  
      // Shrink the donor counter and resync: loadPosts re-fetches the posts
      // (the moved ones disappear), the last-post projection and author
      // stats — everything straight from the server.
      const currentCount = topic?.posts_count || posts.length;
      const newCount = Math.max(1, currentCount - movedCount);
      const newTotalPages = Math.max(1, Math.ceil(newCount / ITEMS_PER_PAGE));
  
      setTopic((prev) => (prev ? { ...prev, posts_count: newCount } : prev));
  
      if (currentPage > newTotalPages) {
        navigate(`/topic/${topicId}?page=${newTotalPages}`);
      } else {
        await loadPosts?.(currentPage);
      }
    } catch (err) {
      console.error('[move posts error]', err);
      showToast(err.message || t('forum.move_posts_error'), 'danger');
    }
  };
  const handleOpenRepVote = useCallback((post, postNumber) => {
    // Legacy parity guards: authenticated non-spectator, not own post,
    // not already voted by this user.
    if (!post) return;
    if (!currentUser || profile?.role === 'spectator') return;
    if (!post.author?.user_id || post.author?.user_id === currentUser.uid) return;
    if (myVotes?.[post.id]) return;
    setModalState((prev) => ({
      ...prev,
      repTargetPost: post,
      repTargetPostNumber: postNumber ?? null,
      repValue: 1,
      repComment: '',
      showRepModal: true,
    }));
  }, [setModalState, currentUser, profile, myVotes]);

  const handleConfirmRepVote = useCallback(async () => {
    const repTargetPost = modalState.repTargetPost;
    const repValue = modalState.repValue;
    if (!repTargetPost || !currentUser?.uid || !repTargetPost.author?.user_id) return;
    setModalState((prev) => ({ ...prev, submittingRep: true }));
    try {
      // The cast returns the vote record ({ vote, ... }); keep it, so the
      // vote-info modal can edit the comment right away. A hand-built entry
      // without id/post_id made Save silently no-op (see handleUpdateRepComment).
      const res = await voteOnPost(
        currentUser.uid,
        repTargetPost.author?.user_id,
        repTargetPost.id,
        topicId,
        repValue,
        modalState.repComment,
        topic?.title,
        modalState.repTargetPostNumber,
        profile?.nickname || currentUser.displayName || 'User'
      );
      const castVote = res?.vote;

      // Optimistic update for posts — the rep badge must re-render without a reload.
      setPosts((prev) => prev.map((p) => (
        p.id === repTargetPost.id
          ? { ...p, karma: (p.karma || 0) + repValue }
          : p
      )));

      // Optimistic update for the pinned first post if it's the target.
      setPinnedFirstPost((prev) => (prev && prev.id === repTargetPost.id
        ? { ...prev, karma: (prev.karma || 0) + repValue }
        : prev));

      // Optimistic update for authorStats (the author's reputation).
      const repAuthorId = repTargetPost.author?.user_id;
      setAuthorStats?.((prev) => {
        if (!repAuthorId || !prev || !(repAuthorId in prev) || !prev[repAuthorId]) return prev;
        const stats = prev[repAuthorId];
        return {
          ...prev,
          [repAuthorId]: {
            ...stats,
            reputation: (stats.reputation || 0) + repValue,
          },
        };
      });

      setModalState((prev) => ({ ...prev, showRepModal: false }));

      // Record the own vote so the voted badge shows immediately. The real
      // record travels (id/post_id/target_id), so the vote-info modal can
      // save a comment edit without a reload; post_id is set explicitly as
      // a fallback if the response ever lacks the vote.
      setMyVotes?.((prev) => ({
        ...prev,
        [repTargetPost.id]: {
          ...(castVote || {}),
          post_id: repTargetPost.id,
          value: repValue,
          comment: modalState.repComment,
          voter_nickname: profile?.nickname || currentUser.displayName || 'User',
          topic_title: topic?.title || '',
          post_number: modalState.repTargetPostNumber,
          created_at: castVote?.created || { toDate: () => new Date() },
        },
      }));

      recordActivity?.();
      showToast(t('forum.reputation_updated'));
    } catch (err) {
      console.error('[rep vote error]', err);
      showToast(err.message || 'Failed to submit vote', 'danger');
    } finally {
      if (isMountedRef.current) {
        setModalState((prev) => ({
          ...prev,
          submittingRep: false,
          repTargetPost: null,
          repTargetPostNumber: null,
        }));
      }
    }
  }, [topicId, currentUser, modalState, setModalState, showToast, isMountedRef, topic, setPosts, setPinnedFirstPost, setAuthorStats, setMyVotes, profile, recordActivity, t]);

  const handleShowVoters = useCallback((post, postNum, options = {}) => {
    const hasReputationActivity = Boolean(
      post?.author?.user_id && ((post?.reputation_votes_count || 0) > 0 || (post?.karma || 0) !== 0)
    );
    const hasReactions = enableReactions && Array.isArray(post?.reactions) && post.reactions.length > 0;
    setModalState((prev) => ({
      ...prev,
      selectedPostForVoters: {
        id: post.id,
        postNumber: postNum,
        initialTab: enableReactions ? (options.tab || null) : 'reputation',
        hasReputationActivity,
        hasReactions,
        initialReactionKey: enableReactions ? (options.reactionKey || null) : null,
      },
      showPostVotersModal: true,
    }));
  }, [setModalState, enableReactions]);

  const handleShowVoteInfo = useCallback((vote) => {
    setModalState((prev) => ({ ...prev, selectedVote: vote, showVoteInfoModal: true }));
  }, [setModalState]);

  const handleUpdateRepComment = useCallback(async () => {
    // The re-cast route identifies the vote by voter + post/target, not by
    // the record id — a just-cast vote has no id in local state until the
    // page reloads, and gating on it made Save silently do nothing.
    if (!modalState.selectedVote?.post_id && !modalState.selectedVote?.target_id) return;
    setModalState((prev) => ({ ...prev, savingRepComment: true }));
    try {
      await updateReputationComment(modalState.selectedVote, modalState.editingRepComment);
      const updatedVote = { ...modalState.selectedVote, comment: modalState.editingRepComment };
      setModalState((prev) => ({
        ...prev,
        selectedVote: prev.selectedVote ? { ...prev.selectedVote, comment: modalState.editingRepComment } : null,
        isEditingRepComment: false,
      }));
      // Keep the voted-badge entry in sync (legacy parity).
      setMyVotes?.((prev) => ({
        ...prev,
        [modalState.selectedVote.post_id]: updatedVote,
      }));
      showToast(t('forum.reputation_comment_updated'));
    } catch (err) {
      console.error('[update rep comment error]', err);
      showToast(err.message || 'Failed to update reputation comment', 'danger');
    } finally {
      if (isMountedRef.current) setModalState((prev) => ({ ...prev, savingRepComment: false }));
    }
  }, [modalState, setModalState, showToast, isMountedRef, setMyVotes, t]);

  const saveTopicSection = useCallback(async (payload, setSavingFlag) => {
    if (!topicId) return;
    setSavingFlag(true);
    try {
      const res = await updateTopic(topicId, payload, currentUser?.uid);
      const serverTopic = res?.topic;
      setTopic((prev) => (prev ? { ...prev, ...payload, ...(serverTopic || {}) } : prev));
      scheduleForumStateRefresh?.();
      showToast(t('forum.topic_settings_saved'), 'success');
    } catch (err) {
      console.error('[update topic settings error]', err);
      showToast(err?.message || t('forum.topic_settings_save_error'), 'danger');
    } finally {
      if (isMountedRef.current) setSavingFlag(false);
    }
  }, [topicId, currentUser?.uid, setTopic, scheduleForumStateRefresh, showToast, t, isMountedRef]);

  const handleSaveDisplaySettings = useCallback((displayPayload) => {
    return saveTopicSection(displayPayload, setSavingDisplaySettings);
  }, [saveTopicSection]);

  const handleSaveSpecialSettings = useCallback((specialPayload) => {
    return saveTopicSection(specialPayload, setSavingSpecialSettings);
  }, [saveTopicSection]);

  return {
    modalState,
    setModalState,
    handleStartEdit,
    handleCancelEdit,
    handleSaveEdit,
    handleSaveDisplaySettings,
    handleSaveSpecialSettings,
    savingDisplaySettings,
    savingSpecialSettings,
    handleConfirmDeleteTopic,
    handleConfirmMoveTopic,
    handleConfirmMovePosts,
    handleOpenRepVote,
    handleConfirmRepVote,
    handleShowVoters,
    handleShowVoteInfo,
    handleUpdateRepComment,
  };
};

