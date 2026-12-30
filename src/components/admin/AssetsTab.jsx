import React, { useCallback, useEffect, useRef, useState } from 'react';
import { TooltipTrigger } from '../common/Tooltip';
import { Upload, Copy, ExternalLink, Trash2, RefreshCw, Image as ImageIcon } from 'lucide-react';
import { useI18n } from '../../contexts/I18nProvider';
import { useToast } from '../../contexts/ToastProvider';
import { listAssets, getAssetStats, uploadAsset, replaceAsset, deleteAsset } from '../../api/assets';
import { resolveAvatarUrl } from '../../api/avatars';
import ConfirmModal from '../common/ConfirmModal';
import AdminTabHeader from './AdminTabHeader';
import './AssetsTab.css';

// Forum assets (Appearance → Forum Assets): admin-uploaded images for use
// across the forum — post banners, header/footer art, design images. The
// tab shows what the uploads take together and how much disk the server
// has left, and every asset carries a copyable link to paste where the
// image is needed.
//
// Theming: the shared UI classes from src/styles/ui.css — no per-tab copies, no
// react-bootstrap, no Bootstrap utility classes, no inline styles. The disk
// bar is an SVG fill, like the ranked bars in VisitsTab, so no width has to
// ride an inline style.

const MAX_ASSET_BYTES = 10 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]);
const ALLOWED_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp', '.gif'];

const isValidAssetFile = (file) => {
  if (file.type && ALLOWED_MIME_TYPES.has(file.type.toLowerCase())) {
    return true;
  }
  const lowerName = (file.name || '').toLowerCase();
  return ALLOWED_EXTENSIONS.some((ext) => lowerName.endsWith(ext));
};

const formatBytes = (bytes) => {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(1)} GB`;
};

// The server stores created_at as "2026-11-30 22:15:00.000Z" (see
// forumAssetPayload): swapping the space for a T makes it strict ISO, which
// every browser parses. An unparseable value falls back to the bare date.
const formatDate = (value) => {
  if (!value) return '';
  const parsed = new Date(String(value).replace(' ', 'T'));
  if (Number.isNaN(parsed.getTime())) return String(value).slice(0, 10);
  return parsed.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
};

export default function AssetsTab() {
  const { t } = useI18n();
  const { showToast } = useToast();
  const fileInputRef = useRef(null);
  const replaceInputRef = useRef(null);
  const replaceTargetRef = useRef(null);

  const [assets, setAssets] = useState([]);
  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [replacingId, setReplacingId] = useState('');
  const [error, setError] = useState('');
  const [confirmState, setConfirmState] = useState({ show: false, title: '', message: '', onConfirm: null });

  const refresh = useCallback(async () => {
    try {
      const [list, statsRes] = await Promise.all([listAssets(), getAssetStats()]);
      setAssets(list);
      setStats(statsRes);
      setError('');
    } catch (err) {
      console.error(err);
      setError(t('admin.assets.error_load'));
    }
  }, [t]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    refresh().finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [refresh]);

  const handleFiles = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0 || uploading) return;

    const invalidType = files.find((file) => !isValidAssetFile(file));
    if (invalidType) {
      setError(t('admin.assets.error_upload_type'));
      return;
    }
    const tooBig = files.find((file) => file.size > MAX_ASSET_BYTES);
    if (tooBig) {
      setError(t('admin.assets.error_upload_size'));
      return;
    }

    setError('');
    setUploading(true);
    try {
      let uploaded = 0;
      for (const file of files) {
        const asset = await uploadAsset(file);
        if (asset) uploaded += 1;
      }
      showToast(
        uploaded === 1
          ? t('admin.assets.toast_uploaded')
          : t('admin.assets.toast_uploaded_many', { count: uploaded }),
        'success'
      );
      await refresh();
    } catch (err) {
      console.error(err);
      showToast(t('admin.assets.error_upload'), 'danger');
    } finally {
      setUploading(false);
    }
  };

  // Replace keeps the same link: the server swaps the bytes under the
  // same record and stored file name (owner, 2026-12-30).
  const handleReplacePick = (asset) => {
    replaceTargetRef.current = asset;
    replaceInputRef.current?.click();
  };

  const handleReplaceFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    const asset = replaceTargetRef.current;
    replaceTargetRef.current = null;
    if (!file || !asset || replacingId) return;
    if (!isValidAssetFile(file)) {
      setError(t('admin.assets.error_upload_type'));
      return;
    }
    if (file.size > MAX_ASSET_BYTES) {
      setError(t('admin.assets.error_upload_size'));
      return;
    }
    setError('');
    setReplacingId(asset.id);
    try {
      await replaceAsset(asset.id, file);
      showToast(t('admin.assets.toast_replaced'), 'success');
      await refresh();
    } catch (err) {
      console.error(err);
      showToast(t('admin.assets.error_replace'), 'danger');
    } finally {
      setReplacingId('');
    }
  };

  const handleCopy = async (asset) => {
    try {
      await navigator.clipboard.writeText(resolveAvatarUrl(asset.url));
      showToast(t('admin.assets.toast_copied'), 'success');
    } catch (err) {
      console.error(err);
      showToast(t('admin.assets.error_copy'), 'danger');
    }
  };

  const handleDelete = (asset) => {
    setConfirmState({
      show: true,
      title: t('admin.assets.confirm_delete_title'),
      message: t('admin.assets.confirm_delete_message'),
      onConfirm: async () => {
        try {
          await deleteAsset(asset.id);
          showToast(t('admin.assets.toast_deleted'), 'success');
          await refresh();
        } catch (err) {
          console.error(err);
          showToast(t('admin.assets.error_delete'), 'danger');
        }
      },
    });
  };

  const diskUsedBytes = stats && stats.diskTotalBytes > 0
    ? Math.max(0, stats.diskTotalBytes - stats.diskFreeBytes)
    : 0;
  const diskUsedPercent = stats && stats.diskTotalBytes > 0
    ? Math.min(100, Math.round((diskUsedBytes / stats.diskTotalBytes) * 100))
    : 0;

  return (
    <div className="ui-stack ui-stack--md assets-tab">
      <AdminTabHeader
        icon={ImageIcon}
        title={t('admin.tabs.designs_assets')}
        actionsDescription={t('admin.assets.desc')}
        actions={(
          <button
            type="button"
            className="ui-btn ui-btn--primary"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
          >
            {uploading ? null : <Upload size={18} aria-hidden="true" />}
            <span>{uploading ? t('admin.assets.uploading') : t('admin.assets.upload_btn')}</span>
          </button>
        )}
      />
      <div className="ui-card">
        <div className="ui-card__body assets-stats">
          <div className="assets-stat">
            <span className="assets-stat__value">{stats ? stats.count : '—'}</span>
            <span className="ui-muted">{t('admin.assets.stat_files')}</span>
          </div>
          <div className="assets-stat">
            <span className="assets-stat__value">{stats ? formatBytes(stats.totalBytes) : '—'}</span>
            <span className="ui-muted">{t('admin.assets.stat_uploaded')}</span>
          </div>
          <div className="assets-stat">
            <span className="assets-stat__value">{stats ? formatBytes(stats.diskFreeBytes) : '—'}</span>
            <span className="ui-muted">{t('admin.assets.stat_disk_free')}</span>
          </div>
          {stats && stats.diskTotalBytes > 0 && (
            <div className="assets-disk">
              <div className="assets-bar" role="img" aria-label={t('admin.assets.disk_used', { used: formatBytes(diskUsedBytes), total: formatBytes(stats.diskTotalBytes), percent: diskUsedPercent })}>
                <svg width="100%" height="10" aria-hidden="true">
                  <rect x="0" y="0" width="100%" height="10" rx="5" className="assets-bar__track" />
                  <rect x="0" y="0" width={`${diskUsedPercent}%`} height="10" rx="5" className="assets-bar__fill" />
                </svg>
              </div>
              <span className="ui-muted">
                {t('admin.assets.disk_used', { used: formatBytes(diskUsedBytes), total: formatBytes(stats.diskTotalBytes), percent: diskUsedPercent })}
              </span>
            </div>
          )}
        </div>
      </div>

      <input
        id="assets-file-input"
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        multiple
        hidden
        onChange={handleFiles}
      />

      <input
        id="assets-replace-input"
        ref={replaceInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        hidden
        onChange={handleReplaceFile}
      />

      {error && (
        <div className="ui-notice ui-notice--danger">{error}</div>
      )}

      {loading ? (
        <p className="ui-muted">{t('admin.assets.loading')}</p>
      ) : assets.length === 0 ? (
        <p className="ui-muted">{t('admin.assets.empty')}</p>
      ) : (
        <div className="assets-grid">
          {assets.map((asset) => (
            <article key={asset.id} className="ui-card assets-card">
              {asset.url && (
                <div className="assets-card__thumb">
                  <img src={`${resolveAvatarUrl(asset.url)}?v=${encodeURIComponent(asset.updated_at || asset.created_at || '')}`} alt={asset.name} loading="lazy" />
                </div>
              )}
              <div className="assets-card__body">
                <TooltipTrigger content={asset.name}><span className="assets-card__name">{asset.name}</span></TooltipTrigger>
                <span className="ui-muted">
                  {formatBytes(asset.size_bytes)}
                  {formatDate(asset.created_at) ? ` · ${formatDate(asset.created_at)}` : ''}
                </span>
                <div className="ui-actions">
                  <TooltipTrigger content={t('admin.assets.copy_url')}>
                    <button
                      type="button"
                      className="ui-btn ui-btn--secondary ui-btn--icon"
                      onClick={() => handleCopy(asset)}
                      aria-label={t('admin.assets.copy_url')}
                    >
                      <Copy size={16} aria-hidden="true" />
                    </button>
                  </TooltipTrigger>
                  <TooltipTrigger content={t('admin.assets.open')}>
                    <a
                      className="ui-btn ui-btn--secondary ui-btn--icon"
                      href={resolveAvatarUrl(asset.url)}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={t('admin.assets.open')}
                    >
                      <ExternalLink size={16} aria-hidden="true" />
                    </a>
                  </TooltipTrigger>
                  <TooltipTrigger content={replacingId === asset.id ? t('admin.assets.replacing') : t('admin.assets.replace')}>
                    <button
                      type="button"
                      className="ui-btn ui-btn--secondary ui-btn--icon"
                      onClick={() => handleReplacePick(asset)}
                      disabled={replacingId === asset.id}
                      aria-label={replacingId === asset.id ? t('admin.assets.replacing') : t('admin.assets.replace')}
                    >
                      <RefreshCw size={16} aria-hidden="true" />
                    </button>
                  </TooltipTrigger>
                  <TooltipTrigger content={t('admin.assets.delete')}>
                    <button
                      type="button"
                      className="ui-btn ui-btn--danger ui-btn--icon"
                      onClick={() => handleDelete(asset)}
                      aria-label={t('admin.assets.delete')}
                    >
                      <Trash2 size={16} aria-hidden="true" />
                    </button>
                  </TooltipTrigger>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}

      <ConfirmModal
        show={confirmState.show}
        title={confirmState.title}
        message={confirmState.message}
        onConfirm={confirmState.onConfirm}
        onHide={() => setConfirmState((prev) => ({ ...prev, show: false }))}
      />
    </div>
  );
}
