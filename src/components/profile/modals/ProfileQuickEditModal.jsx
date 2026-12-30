import React, { useEffect, useRef, useState } from 'react';
import { Save } from 'lucide-react';
import { useI18n } from '../../../contexts/I18nProvider';
import { useAuth } from '../../../contexts/AuthProvider';
import { useDesign } from '../../../contexts/DesignProvider';
import ForumModal from '../../common/ForumModal';
import ForumSpinner from '../../common/ForumSpinner';
import AvatarUploader from '../../common/AvatarUploader';
import ProfileHeroUploader from '../../common/ProfileHeroUploader';

const PIECE_LABEL_KEYS = {
  nickname: 'profile.nickname',
  status_line: 'profile.status_line',
  avatar: 'profile.avatar',
  hero: 'profile.hero',
};

/**
 * ProfileQuickEditModal — edit ONE piece of the own profile header
 * (nickname, status line, avatar, hero banner) from the Preview tab,
 * where people look for it, instead of hunting through the Account tab.
 *
 * The input and the staged picture live HERE, not in the account form:
 * cancelling leaves the Account tab (including a pick staged there)
 * untouched, and Save goes through formState.saveProfilePiece, which
 * writes only this piece. The parent remounts the modal per piece
 * (key={piece}), so local state always starts from the current value.
 *
 * backdrop="static": a form modal must not close on an outside click and
 * throw the typed value away.
 */
const ProfileQuickEditModal = ({
  piece,
  onHide,
  uid,
  formState,
}) => {
  const { t } = useI18n();
  const { profile, settings } = useAuth();
  const { resolvedDesign } = useDesign();

  const {
    accountFormData,
    savingAccount,
    saveProfilePiece,
    handleDeleteAvatar,
    handleDeleteHero,
  } = formState;

  const isTextPiece = piece === 'nickname' || piece === 'status_line';
  const [text, setText] = useState(() => (isTextPiece ? accountFormData[piece] || '' : ''));
  const [stagedFile, setStagedFile] = useState(null);
  const [stagedUrl, setStagedUrl] = useState(null);
  const [stagedPreview, setStagedPreview] = useState('');
  const stagedPreviewRef = useRef('');
  useEffect(() => {
    stagedPreviewRef.current = stagedPreview;
  }, [stagedPreview]);

  // The blob preview is owned here (the uploader only paints it), so it is
  // revoked here when the modal goes away with a pick still staged.
  useEffect(() => () => {
    if (stagedPreviewRef.current.startsWith('blob:')) {
      URL.revokeObjectURL(stagedPreviewRef.current);
    }
  }, []);

  if (!piece) return null;

  const clearStaged = () => {
    if (stagedPreview.startsWith('blob:')) {
      URL.revokeObjectURL(stagedPreview);
    }
    setStagedPreview('');
    setStagedFile(null);
    setStagedUrl(null);
  };

  const stageFile = (blob, filename) => {
    if (stagedPreview.startsWith('blob:')) {
      URL.revokeObjectURL(stagedPreview);
    }
    setStagedUrl(null);
    setStagedFile({ blob, filename });
    setStagedPreview(URL.createObjectURL(blob));
  };

  const stageUrl = (rawUrl) => {
    const url = (rawUrl || '').trim();
    if (!url) return;
    if (stagedPreview.startsWith('blob:')) {
      URL.revokeObjectURL(stagedPreview);
    }
    setStagedFile(null);
    setStagedUrl(url);
    setStagedPreview(url);
  };

  const canSave = !savingAccount && (isTextPiece
    ? piece !== 'nickname' || text.trim().length > 0
    : Boolean(stagedFile || stagedUrl));

  const handleSave = async () => {
    const payload = isTextPiece
      ? text
      : stagedFile
        ? { file: stagedFile }
        : { url: stagedUrl };
    const saved = await saveProfilePiece(piece, payload);
    if (saved) onHide();
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (canSave) handleSave();
  };

  const title = `${t('editor.edit')}: ${t(PIECE_LABEL_KEYS[piece])}`;

  return (
    <ForumModal
      show
      onHide={onHide}
      title={title}
      backdrop="static"
      footer={(
        <div className="ui-actions">
          <button
            type="button"
            className="ui-btn ui-btn--outline-secondary"
            onClick={onHide}
            disabled={savingAccount}
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="ui-btn ui-btn--primary"
            onClick={handleSave}
            disabled={!canSave}
          >
            {savingAccount ? (
              <>
                <ForumSpinner size="sm" />
                <span>{t('common.loading')}</span>
              </>
            ) : (
              <>
                <Save size={16} aria-hidden="true" />
                <span>{t('common.save')}</span>
              </>
            )}
          </button>
        </div>
      )}
    >
      <form className="ui-form" onSubmit={handleSubmit}>
        {piece === 'nickname' && (
          <div className="ui-form__group">
            <label htmlFor="profile-quick-nickname" className="ui-form__label">
              {t('profile.nickname')}
            </label>
            <input
              id="profile-quick-nickname"
              type="text"
              className="ui-form__control"
              value={text}
              onChange={(e) => setText(e.target.value)}
              autoFocus
            />
          </div>
        )}

        {piece === 'status_line' && (
          <div className="ui-form__group">
            <div className="profile-split">
              <label htmlFor="profile-quick-status-line" className="ui-form__label">
                {t('profile.status_line')}
              </label>
              <span className="ui-muted">{text.length}/30</span>
            </div>
            <input
              id="profile-quick-status-line"
              type="text"
              className="ui-form__control"
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={30}
              autoFocus
            />
          </div>
        )}

        {piece === 'avatar' && (
          <div className="ui-form__group">
            <AvatarUploader
              label={<span className="ui-form__label">{t('profile.avatar')}</span>}
              value={accountFormData.avatar_url}
              name={accountFormData.nickname}
              customPlaceholder={resolvedDesign?.placeholderNoAvatar}
              onStage={stageFile}
              onStageUrl={stageUrl}
              stagedPreview={stagedPreview}
              onClearStaged={clearStaged}
              allowGifs={settings?.allowGifAvatars !== false}
              storagePath={`users/${uid}/avatar`}
              size={100}
              canUpload={profile?.status !== 'pending'}
              disabled={false}
            />
            {accountFormData.avatar_url && (
              <div>
                <button
                  type="button"
                  className="ui-btn ui-btn--ghost ui-btn--danger ui-btn--sm"
                  onClick={() => handleDeleteAvatar(null)}
                >
                  {t('profile.avatar_delete')}
                </button>
              </div>
            )}
          </div>
        )}

        {piece === 'hero' && (
          <div className="ui-form__group">
            <ProfileHeroUploader
              label={<span className="ui-form__label">{t('profile.hero')}</span>}
              value={accountFormData.hero_url}
              onStage={stageFile}
              onStageUrl={stageUrl}
              stagedPreview={stagedPreview}
              onClearStaged={clearStaged}
              canUpload={profile?.status !== 'pending'}
              disabled={false}
            />
            {accountFormData.hero_url && (
              <div>
                <button
                  type="button"
                  className="ui-btn ui-btn--ghost ui-btn--danger ui-btn--sm"
                  onClick={() => handleDeleteHero(null)}
                >
                  {t('profile.hero_delete')}
                </button>
              </div>
            )}
          </div>
        )}
      </form>
    </ForumModal>
  );
};

export default ProfileQuickEditModal;
