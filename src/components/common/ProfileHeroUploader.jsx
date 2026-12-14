import React, { useRef, useState } from 'react';
import { FolderOpen, Link2, X } from 'lucide-react';
import { useI18n } from '../../contexts/I18nProvider';
import { resolveAvatarUrl } from '../../api/avatars';
import ForumSpinner from './ForumSpinner';

const MAX_SIZE_BYTES = 2 * 1024 * 1024;
const ALLOWED_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
const ALLOWED_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp', '.gif'];

/**
 * ProfileHeroUploader — staged file/URL picker for the profile hero banner.
 *
 * The wide counterpart of AvatarUploader's staged mode: picking a file hands
 * the ORIGINAL bytes to `onStage` (no server round-trip, no downscale — a
 * banner's value is its resolution) and the caller uploads them on Save;
 * confirming a URL hands the string to `onStageUrl`. `stagedPreview` paints
 * over the saved `value` while a pick is pending and is owned (and revoked)
 * by the caller. Native markup on `.ui-*` primitives — no react-bootstrap.
 */
const ProfileHeroUploader = ({
  value,
  label,
  onStage,
  onStageUrl,
  stagedPreview = '',
  onClearStaged,
  canUpload = true,
  disabled = false,
}) => {
  const fileInputRef = useRef(null);
  const { t } = useI18n();
  const [mode, setMode] = useState('preview'); // 'preview' | 'url'
  const [urlInput, setUrlInput] = useState(value || '');
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');

  // A staged pick paints over the saved banner; the saved value may be a
  // host-agnostic /api/files path, so it resolves before paint.
  const displaySrc = stagedPreview || resolveAvatarUrl(value);

  const handleFileChange = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (!ALLOWED_TYPES.includes(file.type)) {
      setError(t('profile.error_only_images'));
      return;
    }
    if (file.size > MAX_SIZE_BYTES) {
      setError(`${t('profile.error_file_size')} (Max 2MB)`);
      return;
    }

    setError('');
    setChecking(true);
    try {
      // No resize: the bytes are staged as picked. The server sniffs the
      // format from the magic bytes either way.
      onStage(file, file.name || 'hero.png');
      setMode('preview');
    } finally {
      setChecking(false);
    }
  };

  const handleUrlConfirm = () => {
    const url = urlInput.trim();
    const lower = url.toLowerCase().split('?')[0];
    if (!ALLOWED_EXTENSIONS.some((ext) => lower.endsWith(ext))) {
      setError(t('profile.hero_by_url_error'));
      return;
    }
    setError('');
    onStageUrl(url);
    setMode('preview');
  };

  return (
    <div className="profile-hero-uploader">
      {label && <div className="profile-hero-uploader__label">{label}</div>}

      <div className="profile-hero-uploader__preview">
        {checking ? (
          <div className="profile-hero-uploader__checking">
            <ForumSpinner size="sm" />
          </div>
        ) : displaySrc ? (
          <img src={displaySrc} alt="" className="profile-hero-uploader__img" referrerPolicy="no-referrer" />
        ) : (
          <span className="profile-hero-uploader__empty">{t('profile.hero_help')}</span>
        )}
      </div>

      {mode === 'preview' && !disabled && (
        <>
          <div className="ui-actions profile-hero-uploader__controls">
            {canUpload && (
              <button
                type="button"
                className="ui-btn ui-btn--secondary ui-btn--sm"
                disabled={checking}
                onClick={() => fileInputRef.current?.click()}
              >
                <FolderOpen size={14} aria-hidden="true" />
                <span>{t('profile.upload_file')}</span>
              </button>
            )}
            <button
              type="button"
              className="ui-btn ui-btn--secondary ui-btn--sm"
              disabled={checking}
              onClick={() => { setUrlInput(value || ''); setMode('url'); }}
            >
              <Link2 size={14} aria-hidden="true" />
              <span>{t('profile.by_url')}</span>
            </button>
          </div>
          <p className="ui-muted profile-hero-uploader__hint">{t('profile.hero_help')}</p>
          {stagedPreview && typeof onClearStaged === 'function' && (
            <button
              type="button"
              className="ui-btn ui-btn--ghost ui-btn--danger ui-btn--sm"
              onClick={onClearStaged}
            >
              <X size={14} aria-hidden="true" />
              <span>{t('profile.hero_staged_cancel')}</span>
            </button>
          )}
        </>
      )}

      {mode === 'url' && (
        <div className="profile-hero-uploader__urlrow">
          <input
            id="profile-hero-url"
            aria-label={t('editor.image_url_label')}
            type="url"
            className="ui-form__control"
            value={urlInput}
            autoFocus
            placeholder="https://..."
            onChange={(e) => setUrlInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') handleUrlConfirm(); if (e.key === 'Escape') setMode('preview'); }}
          />
          <button type="button" className="ui-btn ui-btn--primary ui-btn--sm" onClick={handleUrlConfirm}>
            OK
          </button>
          <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" onClick={() => setMode('preview')}>
            {t('common.cancel')}
          </button>
        </div>
      )}

      <input
        id="profile-hero-file-input"
        ref={fileInputRef}
        type="file"
        accept="image/png, image/jpeg, image/webp, image/gif"
        className="profile-hero-uploader__file"
        onChange={handleFileChange}
      />

      {error && <div className="profile-hero-uploader__error">{error}</div>}
    </div>
  );
};

export default ProfileHeroUploader;
