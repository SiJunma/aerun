import React, { useRef, useState } from 'react';
import { Globe, Upload, Link2, X, Loader2 } from 'lucide-react';
import { useI18n } from '../../contexts/I18nProvider';
import { resolveAvatarUrl } from '../../api/avatars';
import './NavbarLogoUploader.css';

const MAX_LOGO_BYTES = 2 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/svg+xml',
]);
const ALLOWED_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg'];

const isValidLogoFile = (file) => {
  if (file.type && ALLOWED_MIME_TYPES.has(file.type.toLowerCase())) {
    return true;
  }
  const lowerName = (file.name || '').toLowerCase();
  return ALLOWED_EXTENSIONS.some((ext) => lowerName.endsWith(ext));
};

const isSafeUrlInput = (raw) => {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/')) return !trimmed.startsWith('//');
  return /^https?:\/\//i.test(trimmed);
};

/**
 * NavbarLogoUploader handles both multipart file uploads (PNG, JPEG, WebP,
 * GIF, SVG up to 2 MB) and external/relative URL entry for the global
 * navbar logo. Mirrors SpinnerUploader; the preview box is wide instead of
 * square because a navbar logo is wide (render cap 135x40 in layout.css).
 */
const NavbarLogoUploader = ({
  id,
  value = '',
  onChange = () => {},
  onUpload,
  onClear,
  disabled = false,
}) => {
  const fileInputRef = useRef(null);
  const { t } = useI18n();
  const [mode, setMode] = useState('preview'); // 'preview' | 'url'
  const [urlInput, setUrlInput] = useState(value || '');
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const [failedSrc, setFailedSrc] = useState('');

  const displaySrc = value
    ? (value.startsWith('blob:') ? value : resolveAvatarUrl(value))
    : '';
  const showImage = Boolean(displaySrc) && failedSrc !== displaySrc;

  const handleFileChange = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (!isValidLogoFile(file)) {
      setError(t('admin.settings.navbar_logo_error_type'));
      return;
    }
    if (file.size > MAX_LOGO_BYTES) {
      setError(t('profile.error_file_size'));
      return;
    }

    setError('');
    setFailedSrc('');
    setUploading(true);
    try {
      if (typeof onUpload !== 'function') {
        throw new Error('no upload handler');
      }
      const nextUrl = await onUpload(file, file.name || 'logo.png');
      if (!nextUrl) {
        throw new Error('upload returned empty navbar logo url');
      }
      onChange(nextUrl);
      setMode('preview');
    } catch (err) {
      console.error('[NavbarLogoUploader] Upload error:', err);
      setError(t('profile.error_upload_failed'));
    } finally {
      setUploading(false);
    }
  };

  const handleUrlConfirm = () => {
    const trimmed = urlInput.trim();
    if (!trimmed) {
      setError('');
      setFailedSrc('');
      if (typeof onClear === 'function') {
        onClear();
      } else {
        onChange('');
      }
      setMode('preview');
      return;
    }
    if (!isSafeUrlInput(trimmed)) {
      setError(t('admin.settings.navbar_logo_error_url'));
      return;
    }
    setError('');
    setFailedSrc('');
    onChange(trimmed);
    setMode('preview');
  };

  const handleClearClick = () => {
    setError('');
    setFailedSrc('');
    setUrlInput('');
    if (typeof onClear === 'function') {
      onClear();
    } else {
      onChange('');
    }
  };


  return (
    <div className="navbar-logo-uploader" id={id ? `${id}-wrapper` : undefined}>
      <div className="navbar-logo-uploader__row">
        <div className="navbar-logo-uploader__preview">
          {uploading ? (
            <Loader2 size={18} className="navbar-logo-uploader__spin" aria-hidden="true" />
          ) : showImage ? (
            <img
              src={displaySrc}
              alt={t('admin.settings.navbar_logo_preview_alt')}
              className="navbar-logo-uploader__img"
              onError={() => setFailedSrc(displaySrc)}
            />
          ) : (
            <Globe size={18} aria-hidden="true" />
          )}
        </div>

        {mode === 'preview' ? (
          <div className="ui-actions">
            <button type="button" id={id} className="ui-btn ui-btn--secondary" disabled={disabled || uploading} onClick={() => fileInputRef.current?.click()}>
              <Upload size={14} aria-hidden="true" />
              <span>{t('profile.upload_file')}</span>
            </button>
            <button type="button" className="ui-btn ui-btn--secondary" disabled={disabled || uploading} onClick={() => { setError(''); setUrlInput(value && !value.startsWith('blob:') ? value : ''); setMode('url'); }}>
              <Link2 size={14} aria-hidden="true" />
              <span>{t('profile.by_url')}</span>
            </button>
            {Boolean(value) && (
              <button type="button" className="ui-btn ui-btn--secondary ui-btn--danger" disabled={disabled || uploading} onClick={handleClearClick}>
                <X size={14} aria-hidden="true" />
                <span>{t('admin.settings.navbar_logo_clear')}</span>
              </button>
            )}
          </div>
        ) : (
          <div className="navbar-logo-uploader__url-box">
            <input id={id} type="url" className="ui-form__control navbar-logo-uploader__input" value={urlInput} placeholder="https://..." disabled={disabled || uploading} onChange={(e) => setUrlInput(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); handleUrlConfirm(); } else if (e.key === 'Escape') { e.preventDefault(); setError(''); setMode('preview'); } }} />
            <button type="button" className="ui-btn ui-btn--primary" disabled={disabled || uploading} onClick={handleUrlConfirm}>OK</button>
            <button type="button" className="ui-btn ui-btn--secondary" disabled={disabled || uploading} onClick={() => { setError(''); setMode('preview'); }}>{t('common.cancel')}</button>
          </div>
        )}
      </div>

      <div className="ui-form__hint">{t('admin.settings.navbar_logo_upload_help')}</div>
      {error && <div className="ui-form__error">{error}</div>}

      <input id="navbar-logo-file-input" ref={fileInputRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml,.svg" hidden onChange={handleFileChange} />
    </div>
  );
};

export default NavbarLogoUploader;

