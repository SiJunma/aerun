import React, { useState, useCallback, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { MessageSquare } from 'lucide-react';
import { fetchPostVoters } from '../../api/reputation';
import { useAuth } from '../../contexts/AuthProvider';
import { useI18n } from '../../contexts/I18nProvider';
import { usePortalTarget } from '../../contexts/PortalTargetContext';
import { TooltipTrigger } from './Tooltip';

/**
 * ReputationHoverPreview
 * Shows a popover with the list of users who voted on a post when the user hovers over the trigger.
 * Stays open when hovering over the popover content.
 *
 * Props:
 *  - postId        {string}   required – Firestore post document ID
 *  - targetUid     {string}   required – Author of the post
 *  - children      {ReactNode} – the trigger element (e.g. the reputation badge)
 *  - lang          {string}   – 'ru' | 'en'
 *  - disabled      {boolean}  – if true, no overlay is shown (just renders children)
 */
const ReputationHoverPreview = ({ postId, targetUid, children, disabled = false }) => {
  const { t } = useI18n();
  const { user } = useAuth();
  const [show, setShow] = useState(false);
  const [voters, setVoters] = useState(null);   // null = not fetched, [] = empty
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const fetchedForRef = useRef(null);           // postId that was last fetched

  const triggerRef = useRef(null);
  const hideTimeoutRef = useRef(null);
  const showTimeoutRef = useRef(null);
  const portalTarget = usePortalTarget();

  const handleMouseEnter = useCallback(async () => {
    if (disabled) return;

    if (hideTimeoutRef.current) {
      clearTimeout(hideTimeoutRef.current);
      hideTimeoutRef.current = null;
    }

    if (showTimeoutRef.current) return; // already scheduling show

    showTimeoutRef.current = setTimeout(async () => {
      setShow(true);
      if (fetchedForRef.current === postId) return; // already cached

      fetchedForRef.current = postId;
      setLoading(true);
      setError(false);
      try {
        const data = await fetchPostVoters(postId, 10);
        setVoters(data.voters || []);
        setTotal(data.total || 0);
      } catch (e) {
        console.error('[ReputationHoverPreview] fetch error:', e);
        setError(true);
        fetchedForRef.current = null; // allow retry
      } finally {
        setLoading(false);
      }
    }, 200); // 200ms delay to avoid accidental triggers
  }, [postId, disabled]);

  const handleMouseLeave = useCallback(() => {
    if (showTimeoutRef.current) {
      clearTimeout(showTimeoutRef.current);
      showTimeoutRef.current = null;
    }

    if (hideTimeoutRef.current) return;

    hideTimeoutRef.current = setTimeout(() => {
      setShow(false);
    }, 300); // 300ms window to move the mouse into the popover
  }, []);

  const keepOpen = useCallback(() => {
    if (hideTimeoutRef.current) {
      clearTimeout(hideTimeoutRef.current);
      hideTimeoutRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      if (showTimeoutRef.current) clearTimeout(showTimeoutRef.current);
      if (hideTimeoutRef.current) clearTimeout(hideTimeoutRef.current);
    };
  }, []);

  // Positioned popover: anchored to the trigger's rect, flipped below
  // when there is no room above (the old Overlay placement="top" flip).
  // Rendered in a portal so a clipping ancestor cannot cut it off.
  // (Hooks live above the disabled early-return — rules of hooks.)
  const [placement, setPlacement] = useState('top');
  const [anchor, setAnchor] = useState(null);

  useEffect(() => {
    if (!show || !triggerRef.current) {
      setAnchor(null);
      return undefined;
    }
    const targetWin = portalTarget?.ownerDocument?.defaultView || window;
    const update = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const place = rect.top < 220 ? 'bottom' : 'top';
      setPlacement(place);
      setAnchor({ left: rect.left + rect.width / 2, top: place === 'top' ? rect.top : rect.bottom });
    };
    update();
    targetWin.addEventListener('scroll', update, true);
    targetWin.addEventListener('resize', update);
    return () => {
      targetWin.removeEventListener('scroll', update, true);
      targetWin.removeEventListener('resize', update);
    };
  }, [show, portalTarget]);

  if (disabled) return children;

  const popover = show && anchor ? (
    <div
      id={`rep-preview-${postId}`}
      className="rep-preview-popover"
      data-placement={placement}
      style={{
        left: anchor.left,
        top: anchor.top,
        transform: placement === 'top' ? 'translate(-50%, calc(-100% - 10px))' : 'translate(-50%, 10px)',
      }}
      onMouseEnter={keepOpen}
      onMouseLeave={handleMouseLeave}
    >
      <span className="rep-preview-popover__arrow" aria-hidden="true" />
      <div className="rep-preview-inner">
        {loading && (
          <div className="rep-preview-status">
            {t('reputation.loading')}
          </div>
        )}

        {!loading && error && (
          <div className="rep-preview-status">
            {t('reputation.load_error')}
          </div>
        )}

        {!loading && !error && voters !== null && voters.length === 0 && (
          <div className="rep-preview-status">
            {t('reputation.none')}
          </div>
        )}

        {!loading && !error && voters && voters.length > 0 && (
          <>
            <div className="rep-preview-title">
              {t('reputation.voted')}
            </div>
            <ul className="rep-preview-list">
              {voters.map((v, i) => (
                <li key={v.voter_id ?? `anon-${i}`} className="rep-preview-item">
                  <span
                    className={`rep-preview-badge ${v.value > 0 ? 'rep-preview-badge--success' : 'rep-preview-badge--danger'}`}
                  >
                    {v.value > 0 ? '+1' : '−1'}
                  </span>
                  {v.voter_id ? (
                    <div className="rep-preview-name-row">
                      <Link
                        to={`/profile/${v.voter_id}`}
                        className="rep-preview-name"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {v.voter_nickname || v.voter_id}
                      </Link>
                      {targetUid && user && (
                        <TooltipTrigger content={t('reputation.view_comment')}>
                          <Link
                            to={`/profile/${targetUid}?tab=reputation&log=${v.voter_id}_post_${postId}`}
                            className="rep-preview-detail-link"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <MessageSquare size={12} aria-hidden="true" />
                          </Link>
                        </TooltipTrigger>
                      )}
                    </div>
                  ) : (
                    <span className="rep-preview-name">
                      {t('reputation.anonymous')}
                    </span>
                  )}
                </li>
              ))}
            </ul>
            {total > voters.length && (
              <div className="rep-preview-more">
                {t('reputation.more', { count: total - voters.length })}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  ) : null;

  return (
    <>
      <span
        ref={triggerRef}
        className="rep-preview-trigger"
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
      >
        {children}
      </span>

      {popover && portalTarget ? createPortal(popover, portalTarget) : null}
    </>
  );
};

export default ReputationHoverPreview;
