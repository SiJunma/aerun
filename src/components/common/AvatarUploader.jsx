import React, { useRef, useState } from 'react';
import { Image as BSImage, Button, Form, InputGroup } from 'react-bootstrap';
import { useI18n } from '../../contexts/I18nProvider';
import { resolveAvatarUrl } from '../../api/avatars';
import { identityAvatar } from '../../utils/identity';
import ForumSpinner from './ForumSpinner';

const isStorageEnabled = true;

/**
 * AvatarUploader
 * Props:
 *   value        – current avatar URL (string)
 *   onChange     – OPTIONAL, called with the new URL when upload/URL change is
 *                  confirmed. Omitted by callers that keep the saved URL
 *                  elsewhere (e.g. a new character's local preview); a missing
 *                  callback must never turn a successful upload into an error.
 *   onUpload     – async (blob, filename) => newUrl. REQUIRED for the file
 *                  picker: the component no longer fabricates a data URL,
 *                  because `avatar_url` is a 512-character text column and an
 *                  inline base64 image can never fit it.
 *   onStage      – OPTIONAL staging callback (blob, filename) => void. When
 *                  present, picking a file STAGES it instead of uploading:
 *                  onUpload is never called, nothing is sent to the server,
 *                  and the resized bytes are handed out for the caller to
 *                  apply on Save. Callers that omit it keep the old
 *                  immediate-upload behaviour (design placeholders, masks).
 *   onStageUrl   – OPTIONAL staging callback (url) => void. When present,
 *                  confirming a URL stages it instead of calling onChange.
 *   stagedPreview – OPTIONAL preview override: what the element paints
 *                  instead of `value` while a staged avatar is pending —
 *                  a local blob: URL for a staged file, the remote URL for
 *                  a staged link. It lives ONLY in this element; the caller
 *                  owns the object URL and revokes it when staging clears.
 *   onClearStaged – OPTIONAL () => void. When present together with
 *                  stagedPreview, a discard control is shown that drops
 *                  the staged pick and restores the saved avatar's preview.
 *   storagePath  – Storage path / identifier
 *   size         – preview circle size in px (default 80)
 *   label        – optional label text
 *   name         – optional display name: seeds the shapes placeholder
 *                  shown while there is no avatar (same mechanism as
 *                  identityAvatar/placeholderAvatarUrl — DiceBear shapes,
 *                  never initials, no third-party avatar service).
 *   customPlaceholder – OPTIONAL resolved no-avatar placeholder
 *                  (resolvedDesign.placeholderNoAvatar): what the preview
 *                  paints while there is no avatar, exactly like every
 *                  other surface. Callers editing the placeholder itself
 *                  (DesignsTab) omit it and see the shapes default.
 */
const AvatarUploader = ({ value, onChange = () => {}, onUpload, onStage, onStageUrl, stagedPreview = '', onClearStaged, _storagePath, size = 80, label, name = '', customPlaceholder, disabled = false, canUpload = true, allowGifs = true }) => {
  const fileInputRef = useRef(null);
  const { t } = useI18n();
  const [mode, setMode] = useState('preview'); // 'preview' | 'url'
  const [urlInput, setUrlInput] = useState(value || '');
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState('');

  // The preview resolves through the ONE identity helper, so an account
  // without an avatar shows the forum's custom placeholder here too —
  // the same picture posts, the navbar and the member list draw — and
  // only falls back to the seeded shapes default when none is set.
  const placeholderSrc = identityAvatar({ name, avatar: '', customPlaceholder, size: size * 2 });
  // The stored value may be a host-agnostic PocketBase file path (what the
  // avatar importer writes), so the preview resolves it; the value itself is
  // left untouched, because it is what gets saved. A staged pick overrides
  // the preview ONLY here — it never reaches `value`, the sidebar, the
  // header or the posts until the caller applies it on Save.
  const displaySrc = stagedPreview || resolveAvatarUrl(value) || placeholderSrc;

  const resizeImage = (file, minSide = 250) => {
    return new Promise((resolve) => {
      if (file.type === 'image/gif') {
        resolve(file);
        return;
      }

      const img = new Image();
      img.src = URL.createObjectURL(file);
      img.onload = () => {
        URL.revokeObjectURL(img.src);
        let width = img.width;
        let height = img.height;

        const shorterSide = Math.min(width, height);
        if (shorterSide > minSide) {
          const ratio = minSide / shorterSide;
          width *= ratio;
          height *= ratio;
        } else {
          resolve(file);
          return;
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, width, height);

        canvas.toBlob((blob) => {
          if (blob) {
            resolve(blob);
          } else {
            resolve(file);
          }
        }, file.type, 0.85);
      };
      img.onerror = () => {
        URL.revokeObjectURL(img.src);
        resolve(file);
      };
    });
  };

  const handleFileChange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const MAX_SIZE_MB = 2;
    const MAX_SIZE_BYTES = MAX_SIZE_MB * 1024 * 1024;
    const ALLOWED_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
    if (allowGifs) ALLOWED_TYPES.push('image/gif');

    if (!ALLOWED_TYPES.includes(file.type)) {
      setError(allowGifs ? 'Only PNG, JPG, WebP, and GIF images are allowed.' : 'Only PNG, JPG, and WebP images are allowed.');
      return;
    }
    if (file.size > MAX_SIZE_BYTES) {
      setError(`${t('profile.error_file_size') || 'File is too large'} (Max ${MAX_SIZE_MB}MB)`);
      return;
    }

    setError('');
    setUploading(true);
    setProgress(50);

    try {
      // resizeImage returns a Blob (a File is passed through for GIFs, which
      // are not re-encoded so animation survives).
      const uploadData = await resizeImage(file);

      // STAGED mode (ProfilePage): the bytes are handed out and previewed
      // locally only — no upload, no toast, no state change anywhere else.
      // The spinner only covers the resize; there is no server round-trip.
      if (typeof onStage === 'function') {
        setUploading(false);
        setProgress(0);
        setMode('preview');
        onStage(uploadData, file.name || 'avatar.png');
        e.target.value = '';
        return;
      }

      setProgress(80);

      // The bytes go to the server as multipart; the response carries the
      // new avatar_url, which is what gets committed to state.
      if (typeof onUpload !== 'function') {
        throw new Error('no upload handler');
      }
      const newUrl = await onUpload(uploadData, file.name || 'avatar.png');
      if (!newUrl) {
        throw new Error('upload returned no avatar url');
      }

      onChange(newUrl);
      setProgress(100);
      setUploading(false);
      setMode('preview');
    } catch (err) {
      console.error('[AvatarUploader] Upload error:', err);
      setUploading(false);
      setProgress(0);
      setError(
        err?.message === 'no upload handler'
          ? 'Avatar upload is not available here yet.'
          : (t('profile.error_upload_failed') || 'Upload failed')
      );
    }

    // Reset input so the same file can be re-selected
    e.target.value = '';
  };

  const handleUrlConfirm = () => {
    const lower = urlInput.toLowerCase().split('?')[0]; // strip query params
    const ALLOWED_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp'];
    if (allowGifs) ALLOWED_EXTENSIONS.push('.gif');
    if (!ALLOWED_EXTENSIONS.some(ext => lower.endsWith(ext))) {
      setError(allowGifs ? 'Only PNG, JPG, WebP, and GIF URLs are allowed.' : 'Only PNG, JPG, and WebP URLs are allowed.');
      return;
    }
    setError('');
    // STAGED mode: the URL is parked for Save, not written into the form —
    // the form carries the RESOLVED saved URL, which must never be sent
    // back as a new avatar.
    if (typeof onStageUrl === 'function') {
      onStageUrl(urlInput);
      setMode('preview');
      return;
    }
    onChange(urlInput);
    setMode('preview');
  };

  return (
    <div className="d-flex flex-column align-items-start gap-2 mb-2">
      {label && <div className="fw-bold small">{label}</div>}

      {/* Preview */}
      <div className="position-relative" style={{ width: size, height: size }}>
        {uploading ? (
          <div
            className="d-flex flex-column align-items-center justify-content-center rounded-circle bg-secondary text-white"
            style={{ width: size, height: size, fontSize: '0.7rem' }}
          >
            <ForumSpinner size="sm" className="forum-spinner--gap-bottom" />
            {progress}%
          </div>
        ) : (
          <BSImage
            src={displaySrc}
            roundedCircle
            style={{ width: size, height: size, objectFit: 'cover' }}
            onError={(e) => { e.target.onerror = null; e.target.src = placeholderSrc; }}
          />
        )}
      </div>

      {/* Controls */}
      {mode === 'preview' && !disabled && (
        <>
          <div className="d-flex gap-2">
            {canUpload && isStorageEnabled && (
              <Button
                variant="outline-secondary"
                size="sm"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
              >
                📁 {t('profile.upload_file')}
              </Button>
            )}
            <Button
              variant="outline-secondary"
              size="sm"
              disabled={uploading}
              onClick={() => { setUrlInput(value || ''); setMode('url'); }}
            >
              🔗 {t('profile.by_url')}
            </Button>
          </div>
          {canUpload && (
            <div className="text-muted" style={{ fontSize: '0.7rem', opacity: 0.8 }}>
              {t('profile.avatar_help', { size: 2 })}
            </div>
          )}
          {stagedPreview && typeof onClearStaged === 'function' && (
            <button
              type="button"
              className="btn btn-link btn-sm p-0 text-danger"
              onClick={onClearStaged}
            >
              {t('profile.avatar_staged_cancel')}
            </button>
          )}
        </>
      )}

      {mode === 'url' && (
        <div className="d-flex flex-column gap-2 w-100" style={{ maxWidth: 360 }}>
          <Form.Control
            type="url"
            value={urlInput}
            autoFocus
            placeholder="https://..."
            onChange={(e) => setUrlInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') handleUrlConfirm(); if (e.key === 'Escape') setMode('preview'); }}
            className="form-control-sm"
          />
          <div className="d-flex gap-2">
            <Button variant="primary" size="sm" onClick={handleUrlConfirm} className="px-3">
              OK
            </Button>
            <Button variant="outline-secondary" size="sm" onClick={() => setMode('preview')} className="px-3">
              {t('common.cancel') || '✕'}
            </Button>
          </div>
        </div>
      )}

      {/* Hidden file input */}
      <input
        ref={fileInputRef}
        type="file"
        accept={allowGifs ? "image/png, image/jpeg, image/webp, image/gif" : "image/png, image/jpeg, image/webp"}
        style={{ display: 'none' }}
        onChange={handleFileChange}
      />

      {error && <div className="text-danger small">{error}</div>}
    </div>
  );
};

export default AvatarUploader;
