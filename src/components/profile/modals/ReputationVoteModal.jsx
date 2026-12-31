// @ts-check
import React from 'react';
import { useI18n } from '../../../contexts/I18nProvider';
import ForumModal from '../../common/ForumModal';
import ForumSpinner from '../../common/ForumSpinner';

/**
 * ReputationVoteModal — modal for casting a reputation vote on a user profile.
 * @param {{
 *   show: boolean, onHide: () => void, targetNickname: string | undefined,
 *   repValue: number, repComment: string, setRepComment: (comment: string) => void,
 *   submittingRep: boolean, onSubmit: () => void
 * }} props
 */
const ReputationVoteModal = ({
  show,
  onHide,
  targetNickname,
  repValue,
  repComment,
  setRepComment,
  submittingRep,
  onSubmit,
}) => {
  const { t } = useI18n();

  return (
    <ForumModal
      show={show}
      onHide={onHide}
      title={t('profile.rep_modal_title')}
      className="reputation-modal"
      footer={
        <div className="ui-actions">
          <button type="button" className="ui-btn ui-btn--outline-secondary" onClick={onHide} disabled={submittingRep}>
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className={repValue > 0 ? 'ui-btn ui-btn--primary' : 'ui-btn ui-btn--danger-solid'}
            onClick={onSubmit}
            disabled={submittingRep}
          >
            {submittingRep ? <ForumSpinner size="sm" /> : null}
            <span>{t('profile.rep_vote_btn')}</span>
          </button>
        </div>
      }
    >
      <div className="profile-vote-summary">
        <p className="profile-vote-summary__title">
          {t('profile.rep_your_vote_for')} <strong>{targetNickname}</strong>:
          <span
            className={`profile-vote-summary__delta ${
              repValue > 0 ? 'profile-vote-summary__delta--pos' : 'profile-vote-summary__delta--neg'
            }`}
          >
            {repValue > 0 ? `+${repValue}` : repValue}
          </span>
        </p>
        <label className="ui-muted" htmlFor="rep-vote-comment">{t('profile.rep_add_comment')}</label>
      </div>
      <div className="ui-form__group">
        <textarea
          id="rep-vote-comment"
          rows={3}
          className="ui-form__textarea"
          value={repComment}
          onChange={(e) => setRepComment(e.target.value)}
          placeholder={t('profile.rep_comment_placeholder')}
          maxLength={200}
        />
        <div className="profile-split ui-muted">
          <span>{t('profile.rep_no_links_hint')}</span>
          <span>{repComment.length}/200</span>
        </div>
      </div>
    </ForumModal>
  );
};

export default ReputationVoteModal;
