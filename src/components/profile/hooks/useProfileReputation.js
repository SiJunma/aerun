import { useState, useEffect, useRef, useCallback } from 'react';
import { useAuth } from '../../../contexts/AuthProvider';
import { useI18n } from '../../../contexts/I18nProvider';
import { useToast } from '../../../contexts/ToastProvider';
import {
  voteOnProfile,
  fetchReputationLogs,
  deleteReputation,
  editReputationEntry,
} from '../../../api/reputation';

export const REP_PER_PAGE = 20;

/**
 * useProfileReputation — handles paginated reputation logs, `?log=` deep-link
 * seek + highlight scrolling, voting modal, comment editing, and entry deletion.
 */
export const useProfileReputation = ({
  uid,
  active,
  highlightLogId,
  setViewedProfile,
  setMyVote,
  onPostReputationDelta,
  onRequestConfirm,
}) => {
  const { t } = useI18n();
  const { profile, recordActivity } = useAuth();
  const { showToast } = useToast();

  const [showRepModal, setShowRepModal] = useState(false);
  const [repComment, setRepComment] = useState('');
  const [repValue, setRepValue] = useState(1);
  const [submittingRep, setSubmittingRep] = useState(false);

  const [repLogs, setRepLogs] = useState([]);
  const [totalRepLogs, setTotalRepLogs] = useState(0);
  const [currentPageRep, setCurrentPageRep] = useState(1);
  const [loadingRepLogs, setLoadingRepLogs] = useState(false);

  const [editingLogId, setEditingLogId] = useState(null);
  const [editLogComment, setEditLogComment] = useState('');
  const [savingLogComment, setSavingLogComment] = useState(false);

  const didSeekRef = useRef(false);
  const lastFetchedPageRef = useRef(null);

  useEffect(() => {
    didSeekRef.current = false;
    lastFetchedPageRef.current = null;
    setCurrentPageRep(1);
    setRepLogs([]);
    setTotalRepLogs(0);
  }, [uid]);

  useEffect(() => {
    if (!uid || !active) return;

    const seekLogId = (highlightLogId && !didSeekRef.current) ? highlightLogId : null;

    if (!seekLogId && lastFetchedPageRef.current === currentPageRep) {
      lastFetchedPageRef.current = null;
      return;
    }

    if (seekLogId) didSeekRef.current = true;

    let isMounted = true;
    const fetchLogs = async () => {
      setLoadingRepLogs(true);
      try {
        const result = await fetchReputationLogs(
          uid,
          seekLogId ? 1 : currentPageRep,
          REP_PER_PAGE,
          seekLogId
        );
        if (isMounted) {
          setRepLogs(result.logs || []);
          setTotalRepLogs(result.total || 0);
          if (result.page) {
            lastFetchedPageRef.current = result.page;
            if (result.page !== currentPageRep) {
              setCurrentPageRep(result.page);
            }
          }
        }
      } catch (err) {
        console.error(err);
      } finally {
        if (isMounted) setLoadingRepLogs(false);
      }
    };

    fetchLogs();
    return () => {
      isMounted = false;
    };
  }, [uid, active, currentPageRep, highlightLogId]);

  useEffect(() => {
    if (active && !loadingRepLogs && repLogs.length > 0 && highlightLogId) {
      const timer = setTimeout(() => {
        const el = document.getElementById(`rep-log-${highlightLogId}`);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }, 300);
      return () => clearTimeout(timer);
    }
  }, [active, loadingRepLogs, repLogs, highlightLogId]);

  const openVoteModal = useCallback((value) => {
    setRepValue(value);
    setShowRepModal(true);
  }, []);

  const handleRepVote = useCallback(async () => {
    if (!profile || profile.uid === uid || profile.role === 'spectator') return;

    const urlRegex = /(https?:\/\/[^\s]+|www\.[^\s]+)/i;
    if (repComment && urlRegex.test(repComment)) {
      showToast(t('profile.rep_error_links'), 'danger');
      return;
    }

    setSubmittingRep(true);
    try {
      await voteOnProfile(profile.uid, uid, repValue, repComment, profile.nickname || 'User');

      setViewedProfile((prev) => ({
        ...prev,
        reputation: (prev?.reputation || 0) + repValue,
      }));

      setRepLogs((prev) => [
        {
          id: `temp-${Date.now()}`,
          voter_id: profile.uid,
          voter_nickname: profile.nickname || profile.displayName || 'User',
          value: repValue,
          comment: repComment,
          created_at: new Date(),
        },
        ...prev,
      ]);

      setShowRepModal(false);
      setMyVote({ value: repValue, comment: repComment });
      setRepComment('');
      showToast(t('profile.rep_success'));
      recordActivity();
    } catch (err) {
      console.error(err);
      showToast(err.message, 'danger');
    } finally {
      setSubmittingRep(false);
    }
  }, [profile, uid, repComment, repValue, setViewedProfile, setMyVote, showToast, t, recordActivity]);

  const handleUpdateLogComment = useCallback(async (logId) => {
    setSavingLogComment(true);
    try {
      // Dedicated edit command, not a re-cast vote: re-posting to the vote
      // route only ever works for your OWN entry (the server looks the vote
      // up by the caller), so correcting somebody else's comment on your
      // profile — the `_others_` case — needs PUT /reputation/{id}, which is
      // gated on edit_self_reputation / edit_others_reputation server-side.
      await editReputationEntry(logId, { comment: editLogComment });
      setRepLogs((prev) => prev.map((l) => (l.id === logId ? { ...l, comment: editLogComment } : l)));
      setEditingLogId(null);
      showToast(t('profile.rep_comment_updated'));
    } catch (err) {
      console.error(err);
      showToast(err.message, 'danger');
    } finally {
      setSavingLogComment(false);
    }
  }, [editLogComment, showToast, t]);

  const handleDeleteLogComment = useCallback((log) => {
    const performDelete = async () => {
      try {
        // Clearing the comment goes through the same edit command as a
        // correction (comment: '') — the vote route would only ever reach
        // the caller's own entry.
        await editReputationEntry(log.id, { comment: '' });
        setRepLogs((prev) => prev.map((l) => (l.id === log.id ? { ...l, comment: '' } : l)));
        showToast(t('profile.comment_deleted'));
      } catch (err) {
        showToast(err.message, 'danger');
      }
    };
    if (onRequestConfirm) {
      onRequestConfirm({
        title: t('profile.delete_comment'),
        message: t('profile.delete_comment_confirm'),
        onConfirm: performDelete,
      });
    } else if (window.confirm(t('profile.delete_comment_confirm'))) {
      performDelete();
    }
  }, [onRequestConfirm, showToast, t]);

  const handleDeleteRepLog = useCallback((log) => {
    const performDelete = async () => {
      try {
        const valueToDelete = log.value;
        const postIdToDeleteFrom = log.post_id;
        await deleteReputation(log.id, profile?.uid);

        setRepLogs((prev) => prev.filter((l) => l.id !== log.id));
        setViewedProfile((prev) => (prev ? {
          ...prev,
          reputation: (prev.reputation || 0) - valueToDelete,
        } : prev));

        if (postIdToDeleteFrom && onPostReputationDelta) {
          onPostReputationDelta(postIdToDeleteFrom, -valueToDelete);
        }

        showToast(t('profile.entry_deleted'));
      } catch (err) {
        console.error(err);
        showToast(err.message, 'danger');
      }
    };

    if (onRequestConfirm) {
      onRequestConfirm({
        title: t('profile.rep_delete'),
        message: t('profile.rep_delete_confirm'),
        onConfirm: performDelete,
      });
    } else {
      performDelete();
    }
  }, [profile?.uid, setViewedProfile, onPostReputationDelta, showToast, t, onRequestConfirm]);

  return {
    repLogs,
    totalRepLogs,
    currentPageRep,
    setCurrentPageRep,
    loadingRepLogs,
    REP_PER_PAGE,
    showRepModal,
    setShowRepModal,
    repComment,
    setRepComment,
    repValue,
    submittingRep,
    openVoteModal,
    handleRepVote,
    editingLogId,
    setEditingLogId,
    editLogComment,
    setEditLogComment,
    savingLogComment,
    handleUpdateLogComment,
    handleDeleteLogComment,
    handleDeleteRepLog,
  };
};
