import React, { useState, useCallback, useRef, useEffect } from 'react';
import { PlusCircle, Edit2, Trash2, Copy, Eye, EyeOff, Palette, Upload, X, Image as ImageIcon, ArrowLeft, Download, Loader2, FlaskConical } from 'lucide-react';
import SpoilerCard from '../common/SpoilerCard';
import ForumModal from '../common/ForumModal';
import ConfirmModal from '../common/ConfirmModal';
import { useI18n } from '../../contexts/I18nProvider';
import { useToast } from '../../contexts/ToastProvider';
import { useAuth } from '../../contexts/AuthProvider';
import {
  createDesign,
  updateDesign,
  deleteDesign,
  uploadDesignFavicon,
  uploadDesignSpinner,
  uploadDesignBackground,
  uploadDesignNavbarLogo,
  uploadDesignPlaceholder,
  updateDefaultDesign,
  uploadDefaultDesignBackground,
  uploadDefaultDesignPlaceholder,
  uploadDefaultDesignFavicon,
  uploadDefaultDesignNavbarLogo,
  uploadDefaultDesignSpinner,
  resolveDesignBaseTheme,
  loadDesignForEdit,
  exportDesignZip,
  importDesignZip,
} from '../../api/designs';
import { uploadSettingsFavicon, uploadSettingsSpinner, uploadSettingsNavbarLogo, uploadIdentityPlaceholder, forceDesign, getGlobalSettings } from '../../api/admin';
import { validateCode } from './codeValidation';
import { resolveAvatarUrl } from '../../api/avatars';
import { builtinThemeLabel as cardBuiltinThemeLabel } from '../../utils/defaultDesignPicker';
import FaviconUploader from './FaviconUploader';
import SpinnerUploader from './SpinnerUploader';
import NavbarLogoUploader from './NavbarLogoUploader';
import AvatarUploader from '../common/AvatarUploader';
import CodeEditorField from './CodeEditorField';
import UserMultiSelect from '../common/UserMultiSelect';
import { TooltipTrigger } from '../common/Tooltip';
import RawHtml from '../common/RawHtml';
import ForumSpinner from '../common/ForumSpinner';
import { useSearchParams } from 'react-router-dom';
import './DesignsTab.css';

const MAX_BACKGROUND_BYTES = 10 * 1024 * 1024;
// A transfer ZIP carries up to eight bundled images (three backgrounds at
// 10 MB each plus five 5 MB slots), so the client-side pick ceiling sits at
// the server's own 64 MB upload limit — an oversized file is refused here
// with a clear message instead of a truncated upload.
const MAX_DESIGN_ZIP_BYTES = 64 * 1024 * 1024;

const DEFAULT_FORM = {
  name: '',
  faviconUrl: '',
  spinnerUrl: '',
  navbarLogoUrl: '',
  forumTitle: '',
  headerHtml: '',
  customFooterHtml: '',
  css: '',
  js: '',
  baseTheme: 'dark',
  showInList: false,
  isActive: false,
  overwriteHeader: false,
  overwriteFooter: false,
  overwriteTitle: false,
  overwriteFavicon: false,
  overwriteSpinner: false,
  overwriteNavbarLogo: false,
  overwriteCss: false,
  overwriteJs: false,
  overwritePlaceholderNoAvatar: false,
  overwritePlaceholderGuest: false,
  bgDefaultUrl: '',
  bgTabletUrl: '',
  bgMobileUrl: '',
  placeholderNoAvatarUrl: '',
  placeholderGuestUrl: '',
  // Designer assignment (S9): account id + the picker chip object.
  assignedUserId: '',
  assignedUser: null,
};

const BG_FIELD_BY_KIND = {
  default: 'bgDefaultUrl',
  tablet: 'bgTabletUrl',
  mobile: 'bgMobileUrl',
};

// Upload-only image field for a card background variant: preview thumbnail
// with a link to the full size, an upload button and a clear button. No URL
// entry (backgrounds are uploads only) and a 10 MB client-side limit.
const BackgroundUploadField = ({ id, label, value, onUpload, onClear, disabled }) => {
  const { t } = useI18n();
  const inputRef = useRef(null);
  const [error, setError] = useState('');
  const [uploading, setUploading] = useState(false);

  const displaySrc = value
    ? (value.startsWith('blob:') ? value : (resolveAvatarUrl(value) || value))
    : '';

  const handleFileChange = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > MAX_BACKGROUND_BYTES) {
      setError(t('admin.designs.background_size_error'));
      return;
    }
    setError('');
    setUploading(true);
    try {
      await onUpload(file, file.name || 'background.png');
    } catch (err) {
      console.error('[BackgroundUploadField] Upload error:', err);
      setError(t('profile.error_upload_failed'));
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="ui-form__group">
      <span className="ui-form__label">{label}</span>
      <div className="ui-actions ui-actions--wide">
        <div className="designs-bg-field__preview">
          {displaySrc ? (
            <TooltipTrigger content={t('admin.designs.background_view')}><a href={displaySrc} target="_blank" rel="noreferrer">
              <img src={displaySrc} alt="" className="designs-bg-field__img" />
            </a></TooltipTrigger>
          ) : (
            <ImageIcon size={18} aria-hidden="true" />
          )}
        </div>
        <div className="ui-actions">
          <button
            type="button"
            className="ui-btn ui-btn--secondary ui-btn--sm"
            disabled={disabled || uploading}
            onClick={() => inputRef.current?.click()}
          >
            <Upload size={14} aria-hidden="true" />
            <span>{uploading ? t('common.loading') : t('admin.designs.background_upload')}</span>
          </button>
          {displaySrc && (
            <a
              className="ui-btn ui-btn--ghost ui-btn--sm"
              href={displaySrc}
              target="_blank"
              rel="noreferrer"
            >
              {t('admin.designs.background_view')}
            </a>
          )}
          {Boolean(value) && (
            <button
              type="button"
              className="ui-btn ui-btn--ghost ui-btn--sm ui-btn--danger"
              disabled={disabled || uploading}
              onClick={onClear}
            >
              <X size={14} aria-hidden="true" />
              <span>{t('admin.designs.background_clear')}</span>
            </button>
          )}
        </div>
      </div>
      {error && <div className="ui-form__error">{error}</div>}
      <input
        ref={inputRef}
        id={id}
        type="file"
        accept="image/*"
        className="designs-bg-field__input"
        onChange={handleFileChange}
      />
    </div>
  );
};

// One overwritable field: a switch ("use this card's own value") above the
// field itself. Switch OFF hides the field entirely — its value stays stored
// but the resolver falls back to surface 1 instead. No greyed-out field and
// no repetitive "off" hint under every toggle: the switch label says what
// switching it on does.
//
// Switch ON, the switch + its field read as one framed block
// (.designs-overwrite-field--on in DesignsTab.css): the enabled sections are
// what an admin scans for, and without the frame a run of open sections
// reads as one undifferentiated sheet — each field's hint runs straight
// into the next toggle. The frame is presence-only; the switch stays the
// control, not a collapse handle.
const OverwriteField = ({ label, overwrite, onToggle, children, id }) => {
  const isOn = Boolean(overwrite);
  return (
    <div className={`ui-form__group designs-overwrite-field${isOn ? ' designs-overwrite-field--on' : ''}`}>
      <label className="ui-switch" htmlFor={id}>
        <input
          id={id}
          type="checkbox"
          className="ui-switch__input"
          checked={isOn}
          onChange={(e) => onToggle(e.target.checked)}
        />
        <span>{label}</span>
      </label>
      {isOn && <div className="designs-overwrite-field__body">{children}</div>}
    </div>
  );
};

const DesignsTab = ({ surface = 'all', designs, defaultDesigns = [], settings, setSettings, updateSettings }) => {
  const { t } = useI18n();
  const { showToast } = useToast();
  // The forum-settings updater arrives as the `updateSettings` prop; the
  // viewer's OWN theme goes through AuthProvider's updateSettings instead.
  const { updateSettings: updateMySettings } = useAuth();

  // Деталь дизайна в адресной строке (как табы у админки): ?design=<id|key>
  // рядом с ?tab=. Открытие карточки пишет параметр (replace, без шага в
  // истории), закрытие/сохранение убирают; ссылка с параметром открывает
  // ту же карточку напрямую (см. эффект ниже).
  const [searchParams, setSearchParams] = useSearchParams();
  const designParam = searchParams.get('design');
  const setDesignParam = useCallback((identity) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (identity) next.set('design', identity);
      else next.delete('design');
      return next;
    }, { replace: true });
  }, [setSearchParams]);

  const [showDetail, setShowDetail] = useState(false);
  // { kind: 'custom' | 'default', id, key? } — null when creating a custom design.
  const [editingTarget, setEditingTarget] = useState(null);
  // True while the detail surface waits for the FULL record (see handleOpenDetail).
  const [detailLoading, setModalLoading] = useState(false);
  // Guards the async open: a close (or a second open) while a fetch is in
  // flight must not let the late answer fill the form afterwards.
  const openNonceRef = useRef(0);
  const [form, setForm] = useState(DEFAULT_FORM);
  const [nameAttempted, setNameAttempted] = useState(false);
  const [fieldValidity, setFieldValidity] = useState({});
  const [pendingFavicon, setPendingFavicon] = useState(null);
  const [faviconPreview, setFaviconPreview] = useState('');
  const [pendingSpinner, setPendingSpinner] = useState(null);
  const [spinnerPreview, setSpinnerPreview] = useState('');
  const [pendingNavbarLogo, setPendingNavbarLogo] = useState(null);
  const [navbarLogoPreview, setNavbarLogoPreview] = useState('');
  const [pendingBg, setPendingBg] = useState({});
  const [pendingPlaceholders, setPendingPlaceholders] = useState({});
  const [s1Validity, setS1Validity] = useState({});
  const [s1Saving, setS1Saving] = useState(false);
  // Which Default Settings spoiler cards are open (id -> bool). All start
  // closed: the admin sees every available setting at once and opens only
  // the card they need, instead of scrolling a long page.
  const [openCards, setOpenCards] = useState({});
  const toggleDefaultsCard = useCallback((id) => {
    setOpenCards((prev) => ({ ...prev, [id]: !prev[id] }));
  }, []);

  const setValidity = useCallback((field) => (valid) => {
    setFieldValidity((prev) => (prev[field] === valid ? prev : { ...prev, [field]: valid }));
  }, []);
  const setS1ValidityFor = useCallback((field) => (valid) => {
    setS1Validity((prev) => (prev[field] === valid ? prev : { ...prev, [field]: valid }));
  }, []);

  const resetFaviconStaging = () => {
    setPendingFavicon(null);
    setFaviconPreview((prev) => {
      if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev);
      return '';
    });
  };

  const resetSpinnerStaging = () => {
    setPendingSpinner(null);
    setSpinnerPreview((prev) => {
      if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev);
      return '';
    });
  };

  const resetNavbarLogoStaging = () => {
    setPendingNavbarLogo(null);
    setNavbarLogoPreview((prev) => {
      if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev);
      return '';
    });
  };

  const resetPendingUploads = () => {
    Object.values(pendingBg).forEach((entry) => {
      if (entry?.url?.startsWith('blob:')) URL.revokeObjectURL(entry.url);
    });
    Object.values(pendingPlaceholders).forEach((entry) => {
      if (entry?.url?.startsWith('blob:')) URL.revokeObjectURL(entry.url);
    });
    setPendingBg({});
    setPendingPlaceholders({});
  };

  const [confirmState, setConfirmState] = useState({
    show: false,
    title: '',
    message: '',
    onConfirm: () => {},
  });

  // ── Force design for everyone (brief §3) ───────────────────────────────
  // The toggle reads the SAVED snapshot, never the staged draft: AdminPage's
  // `settings` prop is the draft (the select below writes straight into it),
  // so a second subscription to the shared cache is what tells this tab what
  // the server actually holds — the saved default, whether a force is on,
  // and which enable it was. The same subscription is what refreshes the
  // toggle after forceDesign() refetches the snapshot.
  const [forceSnapshot, setForceSnapshot] = useState({
    defaultDesignId: '',
    designForceEnabled: false,
    designForceVersion: 0,
  });
  const [forceBusy, setForceBusy] = useState(false);
  useEffect(() => getGlobalSettings((data) => {
    if (!data) return;
    setForceSnapshot({
      defaultDesignId: data.defaultDesignId || '',
      designForceEnabled: Boolean(data.designForceEnabled),
      designForceVersion: Number(data.designForceVersion) || 0,
    });
  }), []);

  // The name of the saved default, for the consent modal: a custom design's
  // name, or the built-in label for a built-in key. Defined after
  // builtinThemeLabel (below) — the toggle handler only reads it on click.
  const applyForceDesign = async (enabled) => {
    setForceBusy(true);
    try {
      const res = await forceDesign({ enabled });
      if (enabled) {
        showToast(t('admin.designs.force_toast_enabled', { count: res?.rewrittenCount ?? 0 }), 'success');
      } else {
        showToast(t('admin.designs.force_toast_disabled'), 'success');
      }
    } catch (err) {
      console.error(err);
      showToast(t('admin.designs.force_toast_error'), 'danger');
    } finally {
      setForceBusy(false);
    }
  };

  // Immediate action, NOT part of the staged defaults form. ON asks for
  // consent first (the rewrite cannot be undone); OFF applies at once.
  const handleForceToggle = (checked) => {
    if (checked) {
      setConfirmState({
        show: true,
        title: t('admin.designs.force_confirm_title'),
        message: t('admin.designs.force_confirm_message', { name: savedDefaultDesignName }),
        onConfirm: () => { void applyForceDesign(true); },
      });
    } else {
      void applyForceDesign(false);
    }
  };

  // Touching the Default design select while a force is on warns that the
  // force turns off when the new default is saved (the server clears it on
  // the save). Nothing is staged until the admin confirms; cancelling leaves
  // the select on the saved value.
  const handleDefaultDesignChange = (nextId) => {
    if (nextId === (settings?.defaultDesignId || '')) return;
    if (forceSnapshot.designForceEnabled) {
      setConfirmState({
        show: true,
        title: t('admin.designs.force_change_warning_title'),
        message: t('admin.designs.force_change_warning_message'),
        onConfirm: () => {
          setSettings((prev) => ({ ...prev, defaultDesignId: nextId }));
        },
      });
      return;
    }
    setSettings((prev) => ({ ...prev, defaultDesignId: nextId }));
  };

  const [deactivateModal, setDeactivateModal] = useState({
    show: false,
    designIdToDeactivate: null,
    replacementId: '',
  });

  // ZIP transfer (export / import) state: which design's export is in
  // flight, and whether an import upload is running. The import file input
  // is hidden and driven by the header button, like the background fields.
  const [exportingId, setExportingId] = useState('');
  const [importing, setImporting] = useState(false);
  const importInputRef = useRef(null);

  const formFromCard = (card) => ({
    name: card.name || '',
    faviconUrl: card.faviconUrl || '',
    spinnerUrl: card.spinnerUrl || '',
    navbarLogoUrl: card.navbarLogoUrl || '',
    forumTitle: card.forumTitle || '',
    headerHtml: card.headerHtml || '',
    customFooterHtml: card.customFooterHtml || '',
    css: card.css || '',
    js: card.js || '',
    baseTheme: card.baseTheme || resolveDesignBaseTheme(card, settings),
    showInList: Boolean(card.showInList),
    isActive: card.isDefaultDesign ? true : Boolean(card.isActive),
    overwriteHeader: Boolean(card.overwriteHeader),
    overwriteFooter: Boolean(card.overwriteFooter),
    overwriteTitle: Boolean(card.overwriteTitle),
    overwriteFavicon: Boolean(card.overwriteFavicon),
    overwriteSpinner: Boolean(card.overwriteSpinner),
    overwriteNavbarLogo: Boolean(card.overwriteNavbarLogo),
    overwriteCss: Boolean(card.overwriteCss),
    overwriteJs: Boolean(card.overwriteJs),
    overwritePlaceholderNoAvatar: Boolean(card.overwritePlaceholderNoAvatar),
    overwritePlaceholderGuest: Boolean(card.overwritePlaceholderGuest),
    bgDefaultUrl: card.bgDefaultUrl || '',
    bgTabletUrl: card.bgTabletUrl || '',
    bgMobileUrl: card.bgMobileUrl || '',
    placeholderNoAvatarUrl: card.placeholderNoAvatarUrl || '',
    placeholderGuestUrl: card.placeholderGuestUrl || '',
    assignedUserId: card.assignedUserId || '',
    assignedUser: card.assignedUserId
      ? { id: card.assignedUserId, nickname: card.assignedUserId, avatar_url: '' }
      : null,
  });

  // The cards this tab renders are LIST SUMMARIES (id/name/show_in_list/
  // bg_default_url/is_active/base_theme) — they carry no css/js/header/
  // footer/title/favicon/placeholder/overwrite fields. The detail surface therefore
  // never builds its form from the card: on open it loads the FULL record
  // with one single-record GET via loadDesignForEdit, cached in
  // sessionStorage for the session (a second open reuses the cached copy
  // with no refetch; a successful save overwrites it). While the record
  // loads the detail surface shows a loading state and the Save button stays off.
  const handleOpenDetail = (target = null) => {
    setNameAttempted(false);
    setFieldValidity({});
    resetFaviconStaging();
    resetSpinnerStaging();
    resetNavbarLogoStaging();
    resetPendingUploads();
    if (!target) {
      setEditingTarget(null);
      setModalLoading(false);
      setForm({ ...DEFAULT_FORM, baseTheme: resolveDesignBaseTheme(null, settings) });
      setShowDetail(true);
      return;
    }
    const nonce = ++openNonceRef.current;
    setEditingTarget(target);
    setDesignParam(target.kind === 'default' ? target.key : target.id);
    setModalLoading(true);
    setForm({ ...DEFAULT_FORM, baseTheme: resolveDesignBaseTheme(target.card, settings) });
    setShowDetail(true);
    loadDesignForEdit(target.kind, target.kind === 'default' ? target.key : target.id, { summary: target.card })
      .then(({ design }) => {
        if (nonce !== openNonceRef.current) return;
        if (!design) {
          showToast(t('admin.designs.error_save'), 'danger');
          setShowDetail(false);
          return;
        }
        setForm(formFromCard(design));
      })
      .catch((err) => {
        console.error(err);
        if (nonce !== openNonceRef.current) return;
        showToast(t('admin.designs.error_save'), 'danger');
        setShowDetail(false);
      })
      .finally(() => {
        if (nonce === openNonceRef.current) setModalLoading(false);
      });
  };

  const handleCloseDetail = () => {
    openNonceRef.current++;
    resetFaviconStaging();
    resetSpinnerStaging();
    resetNavbarLogoStaging();
    resetPendingUploads();
    setShowDetail(false);
    setDesignParam(null);
  };

  // Прямая ссылка на карточку: ?design=<id|key> открывает ту же деталь.
  // Ищется в ОБОИХ списках (custom id или default key): ссылка, сделанная на
  // странице Custom Designs, должна открывать карточку и с Built-in, и
  // наоборот. Неизвестный identity молча игнорируется (список покажет себя сам).
  const handleOpenDetailRef = useRef(handleOpenDetail);
  handleOpenDetailRef.current = handleOpenDetail;
  useEffect(() => {
    if (!designParam || showDetail) return;
    const custom = designs?.find((d) => d.id === designParam);
    if (custom) {
      handleOpenDetailRef.current({ kind: 'custom', id: custom.id, card: custom });
      return;
    }
    const builtin = defaultDesigns?.find((d) => d.key === designParam || d.id === designParam);
    if (builtin) {
      handleOpenDetailRef.current({ kind: 'default', key: builtin.key, card: builtin });
    }
    // handleOpenDetail сам пишет параметр обратно (тот же) — эффекта нет.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [designParam, designs, defaultDesigns]);

  const isDefaultTarget = editingTarget?.kind === 'default';

  // Живое превью («Применить» в редакторах кода): превью карточки привязано к
  // её identity (custom id / default key), превью поверхности 1 — без owner.
  // Создаваемая карточка (editingTarget null) превью не публикует: цели нет.
  const previewOwner = editingTarget ? (isDefaultTarget ? editingTarget.key : editingTarget.id) : undefined;

  // The LIVE list card is the activation authority: the list summaries are
  // re-fetched after every mutation, while the form's isActive comes from
  // the session-cached FULL record (loadDesignForEdit), which a card-level
  // activate/deactivate does not necessarily refresh. Reading the gates off
  // the form let an activated card's edit surface keep "show in user
  // selection list" disabled ("will be available after the design is
  // activated") — the badge said Active, the form said otherwise. The gates
  // below therefore read the card the admin sees; they apply to a custom
  // design being edited (a default card is always "active").
  const editingIsActive = editingTarget?.kind === 'custom'
    ? Boolean(designs.find((d) => d.id === editingTarget.id)?.isActive)
    : form.isActive;

  const handleFaviconUpload = async (blob, filename) => {
    if (!editingTarget) {
      const objectUrl = URL.createObjectURL(blob);
      setPendingFavicon({ blob, filename });
      setFaviconPreview((prev) => {
        if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev);
        return objectUrl;
      });
      return objectUrl;
    }
    const url = isDefaultTarget
      ? await uploadDefaultDesignFavicon(editingTarget.key, blob, filename)
      : await uploadDesignFavicon(editingTarget.id, blob, filename);
    resetFaviconStaging();
    setForm((prev) => ({ ...prev, faviconUrl: url }));
    return url;
  };

  const handleSpinnerUpload = async (blob, filename) => {
    if (!editingTarget) {
      const objectUrl = URL.createObjectURL(blob);
      setPendingSpinner({ blob, filename });
      setSpinnerPreview((prev) => {
        if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev);
        return objectUrl;
      });
      return objectUrl;
    }
    const url = isDefaultTarget
      ? await uploadDefaultDesignSpinner(editingTarget.key, blob, filename)
      : await uploadDesignSpinner(editingTarget.id, blob, filename);
    resetSpinnerStaging();
    setForm((prev) => ({ ...prev, spinnerUrl: url }));
    return url;
  };

  const handleNavbarLogoUpload = async (blob, filename) => {
    if (!editingTarget) {
      const objectUrl = URL.createObjectURL(blob);
      setPendingNavbarLogo({ blob, filename });
      setNavbarLogoPreview((prev) => {
        if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev);
        return objectUrl;
      });
      return objectUrl;
    }
    const url = isDefaultTarget
      ? await uploadDefaultDesignNavbarLogo(editingTarget.key, blob, filename)
      : await uploadDesignNavbarLogo(editingTarget.id, blob, filename);
    resetNavbarLogoStaging();
    setForm((prev) => ({ ...prev, navbarLogoUrl: url }));
    return url;
  };

  const handleBackgroundUpload = async (kind, blob, filename) => {
    const field = BG_FIELD_BY_KIND[kind];
    if (!editingTarget) {
      const objectUrl = URL.createObjectURL(blob);
      setPendingBg((prev) => {
        const old = prev[kind];
        if (old?.url?.startsWith('blob:')) URL.revokeObjectURL(old.url);
        return { ...prev, [kind]: { blob, filename, url: objectUrl } };
      });
      setForm((prev) => ({ ...prev, [field]: objectUrl }));
      return objectUrl;
    }
    const url = isDefaultTarget
      ? await uploadDefaultDesignBackground(editingTarget.key, kind, blob, filename)
      : await uploadDesignBackground(editingTarget.id, kind, blob, filename);
    setForm((prev) => ({ ...prev, [field]: url }));
    return url;
  };

  const handleBackgroundClear = (kind) => {
    const field = BG_FIELD_BY_KIND[kind];
    setPendingBg((prev) => {
      const old = prev[kind];
      if (old?.url?.startsWith('blob:')) URL.revokeObjectURL(old.url);
      const next = { ...prev };
      delete next[kind];
      return next;
    });
    setForm((prev) => ({ ...prev, [field]: '' }));
  };

  // Card placeholders go through AvatarUploader (same component the Settings
  // tab uses for the surface-1 placeholders). For a card that does not exist
  // yet the file is staged until the card is created.
  const handlePlaceholderUpload = async (kind, blob, filename) => {
    const field = kind === 'guest' ? 'placeholderGuestUrl' : 'placeholderNoAvatarUrl';
    if (!editingTarget) {
      const objectUrl = URL.createObjectURL(blob);
      setPendingPlaceholders((prev) => {
        const old = prev[kind];
        if (old?.url?.startsWith('blob:')) URL.revokeObjectURL(old.url);
        return { ...prev, [kind]: { blob, filename, url: objectUrl } };
      });
      setForm((prev) => ({ ...prev, [field]: objectUrl }));
      return objectUrl;
    }
    const url = isDefaultTarget
      ? await uploadDefaultDesignPlaceholder(editingTarget.key, kind, blob, filename)
      : await uploadDesignPlaceholder(editingTarget.id, kind, blob, filename);
    setForm((prev) => ({ ...prev, [field]: url }));
    return url;
  };

  const handlePlaceholderClear = (kind) => {
    const field = kind === 'guest' ? 'placeholderGuestUrl' : 'placeholderNoAvatarUrl';
    setPendingPlaceholders((prev) => {
      const old = prev[kind];
      if (old?.url?.startsWith('blob:')) URL.revokeObjectURL(old.url);
      const next = { ...prev };
      delete next[kind];
      return next;
    });
    setForm((prev) => ({ ...prev, [field]: '' }));
  };

  const handleSave = async () => {
    setNameAttempted(true);
    const trimmedName = form.name.trim();
    if (!trimmedName) return;

    // Backstop re-validation at save time: the fields also report validity
    // live through CodeEditorField, but a value that never changed since the
    // detail surface opened must still block the save. Only fields whose overwrite
    // switch is ON are validated — a hidden field's stored value is unused
    // (surface 1 applies instead) and must not block the save.
    const headerError = form.overwriteHeader ? validateCode('html', form.headerHtml, t) : null;
    const footerError = form.overwriteFooter ? validateCode('html', form.customFooterHtml, t) : null;
    const jsError = form.overwriteJs ? validateCode('javascript', form.js, t) : null;
    if (headerError || footerError || jsError) {
      showToast(t('admin.designs.validation_save_blocked'), 'danger');
      return;
    }

    try {
      if (isDefaultTarget) {
        await updateDefaultDesign(editingTarget.key, { ...form, name: trimmedName });
      } else if (editingTarget) {
        await updateDesign(editingTarget.id, {
          ...form,
          name: trimmedName,
          // The live list card is the activation authority (see
          // editingIsActive): never let a stale cached form copy deactivate
          // a design the card shows as active, nor show it in the list
          // while it is not active.
          isActive: editingIsActive,
          showInList: editingIsActive ? Boolean(form.showInList) : false,
        });
      } else {
        // Staged uploads carry blob: preview URLs — never send those to the
        // server. The payload starts empty for staged fields; the real URLs
        // are patched in right after the create, below.
        const payload = {
          ...form,
          name: trimmedName,
          showInList: false,
          faviconUrl: pendingFavicon ? '' : form.faviconUrl,
          spinnerUrl: pendingSpinner ? '' : form.spinnerUrl,
          navbarLogoUrl: pendingNavbarLogo ? '' : form.navbarLogoUrl,
        };
        Object.entries(pendingBg).forEach(([kind, _entry]) => {
          payload[BG_FIELD_BY_KIND[kind]] = '';
        });
        Object.entries(pendingPlaceholders).forEach(([kind, _entry]) => {
          payload[kind === 'guest' ? 'placeholderGuestUrl' : 'placeholderNoAvatarUrl'] = '';
        });
        const newId = await createDesign(payload);
        const uploaded = {};
        if (pendingFavicon && newId) {
          try {
            uploaded.faviconUrl = await uploadDesignFavicon(newId, pendingFavicon.blob, pendingFavicon.filename);
          } catch (uploadErr) {
            console.error(uploadErr);
            showToast(t('profile.error_upload_failed'), 'danger');
          }
        }
        if (pendingSpinner && newId) {
          try {
            uploaded.spinnerUrl = await uploadDesignSpinner(newId, pendingSpinner.blob, pendingSpinner.filename);
          } catch (uploadErr) {
            console.error(uploadErr);
            showToast(t('profile.error_upload_failed'), 'danger');
          }
        }
        if (pendingNavbarLogo && newId) {
          try {
            uploaded.navbarLogoUrl = await uploadDesignNavbarLogo(newId, pendingNavbarLogo.blob, pendingNavbarLogo.filename);
          } catch (uploadErr) {
            console.error(uploadErr);
            showToast(t('profile.error_upload_failed'), 'danger');
          }
        }
        for (const [kind, entry] of Object.entries(pendingBg)) {
          try {
            uploaded[BG_FIELD_BY_KIND[kind]] = await uploadDesignBackground(newId, kind, entry.blob, entry.filename);
          } catch (uploadErr) {
            console.error(uploadErr);
            showToast(t('profile.error_upload_failed'), 'danger');
          }
        }
        for (const [kind, entry] of Object.entries(pendingPlaceholders)) {
          try {
            uploaded[kind === 'guest' ? 'placeholderGuestUrl' : 'placeholderNoAvatarUrl'] = await uploadDesignPlaceholder(newId, kind, entry.blob, entry.filename);
          } catch (uploadErr) {
            console.error(uploadErr);
            showToast(t('profile.error_upload_failed'), 'danger');
          }
        }
        if (Object.keys(uploaded).length > 0) {
          await updateDesign(newId, uploaded);
        }
      }
      resetFaviconStaging();
      resetSpinnerStaging();
      resetNavbarLogoStaging();
      resetPendingUploads();
      showToast(t('admin.designs.toast_saved'), 'success');
      setShowDetail(false);
      setDesignParam(null);
    } catch (err) {
      console.error(err);
      showToast(t('admin.designs.error_save'), 'danger');
    }
  };

  const handleClone = async (design) => {
    try {
      // A clone needs the FULL record — the card is a list summary and
      // cloning from it would silently drop the css/js/header/footer and
      // every other full-only field. One single-record GET (cached).
      const { design: full } = await loadDesignForEdit('custom', design.id);
      if (!full) {
        showToast(t('admin.designs.error_save'), 'danger');
        return;
      }
      // The description field was removed from the editor (F): a clone must
      // not carry the stale, now uneditable value along.
      const { id: _id, description: _description, assignedUserId: _assignedUserId, assignedToMe: _assignedToMe, ...data } = full;
      await createDesign({
        ...data,
        name: `${data.name} (Copy)`,
        isActive: false,
        showInList: false,
        assignedUserId: '',
      });
      showToast(t('admin.designs.toast_saved'), 'success');
    } catch (err) {
      console.error(err);
      showToast(t('admin.designs.error_save'), 'danger');
    }
  };

  const handleDelete = (design) => {
    if (design.isActive || settings.defaultDesignId === design.id) {
      showToast(t('admin.designs.cant_delete_active'), 'warning');
      return;
    }

    setConfirmState({
      show: true,
      title: t('admin.designs.confirm_delete_title'),
      message: t('admin.designs.confirm_delete_message'),
      onConfirm: async () => {
        try {
          await deleteDesign(design.id);
          showToast(t('admin.designs.toast_deleted'), 'success');
        } catch (err) {
          console.error(err);
          showToast(t('admin.designs.error_delete'), 'danger');
        }
      },
    });
  };

  const initiateDeactivate = (designId) => {
    if (settings.defaultDesignId === designId) {
      const available = designs.filter((d) => d.id !== designId && d.isActive);
      setDeactivateModal({
        show: true,
        designIdToDeactivate: designId,
        replacementId: available.length > 0 ? available[0].id : '',
      });
    } else {
      updateDesign(designId, { isActive: false, showInList: false }).catch(console.error);
    }
  };

  const handleConfirmDeactivate = async () => {
    const { designIdToDeactivate, replacementId } = deactivateModal;
    try {
      await updateDesign(designIdToDeactivate, { isActive: false, showInList: false });
      if (settings.defaultDesignId === designIdToDeactivate) {
        await updateSettings({ ...settings, defaultDesignId: replacementId });
      }
      setDeactivateModal({ show: false, designIdToDeactivate: null, replacementId: '' });
      showToast(t('admin.designs.toast_saved'), 'success');
    } catch (err) {
      console.error(err);
      showToast(t('admin.designs.error_save'), 'danger');
    }
  };

  const toggleActivate = async (design) => {
    if (design.isActive) {
      initiateDeactivate(design.id);
    } else {
      try {
        await updateDesign(design.id, { isActive: true });
        showToast(t('admin.designs.toast_saved'), 'success');
      } catch (err) {
        console.error(err);
        showToast(t('admin.designs.error_save'), 'danger');
      }
    }
  };

  const toggleDefaultShowInList = async (card) => {
    try {
      await updateDefaultDesign(card.key, { showInList: !card.showInList });
      showToast(t('admin.designs.toast_saved'), 'success');
    } catch (err) {
      console.error(err);
      showToast(t('admin.designs.error_save'), 'danger');
    }
  };

  const handlePreview = (designId) => {
    window.open(`/?preview_design=${designId}`, '_blank');
  };

  const handleSandbox = (designRef) => {
    if (!designRef) return;
    window.open(`/sandbox/${encodeURIComponent(designRef)}`, '_blank', 'noopener');
  };

  // ── ZIP transfer ──────────────────────────────────────────────────────────
  // Export downloads the design's transfer package (manifest + bundled
  // images) through a temporary object URL — the same save shape
  // ReactionsManager's example-config download uses. Import uploads a
  // package and the server creates a NEW inactive design from it; the list
  // refreshes through the designs subscription (importDesignZip notifies).
  const handleExport = async (design) => {
    if (exportingId) return;
    setExportingId(design.id);
    try {
      const { blob, filename } = await exportDesignZip(design.id);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      showToast(t('admin.designs.export_toast'), 'success');
    } catch (err) {
      console.error(err);
      showToast(err?.message || t('admin.designs.error_export'), 'danger');
    } finally {
      setExportingId('');
    }
  };

  const handleImportPick = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || importing) return;
    if (!/\.zip$/i.test(file.name) || file.size > MAX_DESIGN_ZIP_BYTES) {
      showToast(t('admin.designs.error_import_file'), 'danger');
      return;
    }
    void handleImport(file);
  };

  const handleImport = async (file) => {
    setImporting(true);
    try {
      const design = await importDesignZip(file);
      showToast(
        t('admin.designs.import_toast', { name: design?.name || file.name }),
        'success'
      );
    } catch (err) {
      console.error(err);
      showToast(err?.message || t('admin.designs.error_import'), 'danger');
    } finally {
      setImporting(false);
    }
  };

  // ── B2: see / apply the design being edited, from the detail surface ────
  // The theme value is the built-in key ('dark'/'light'/'neutral') for a
  // built-in card and the record id for a custom one. Applying a design only
  // makes sense when it can actually render: built-in cards always can, a
  // custom design only while it is active (an inactive one falls back to the
  // forum default, so offering the buttons would silently do nothing).
  const detailThemeValue = isDefaultTarget ? editingTarget?.key : editingTarget?.id;
  const canApplyDetailDesign = Boolean(editingTarget) && (isDefaultTarget || editingIsActive);

  // "Show in user selection list" is available only for an editing custom
  // design that is active (a default design is always selectable; a new
  // design has no record yet). While the full record loads the form is
  // still DEFAULT_FORM, so the loading window blocks the toggle too —
  // flipping it then would be dropped by the load's setForm.
  const showInListDisabled = !isDefaultTarget
    && (detailLoading || !editingTarget || !editingIsActive);

  const handleSetAsMyTheme = async () => {
    if (!detailThemeValue) return;
    try {
      await updateMySettings({ theme: detailThemeValue });
      showToast(t('admin.designs.toast_theme_set'), 'success');
    } catch (err) {
      console.error(err);
      showToast(t('admin.designs.error_save'), 'danger');
    }
  };

  // Same warning as the Default design select: making another design the
  // forum default while a force is on turns the force off when the new
  // default is saved. Nothing is applied until the admin confirms.
  const applyDetailDefault = async () => {
    if (!detailThemeValue) return;
    try {
      const next = { ...settings, defaultDesignId: detailThemeValue };
      await updateSettings(next);
      setSettings((prev) => ({ ...prev, defaultDesignId: detailThemeValue }));
      showToast(t('admin.designs.toast_default_set'), 'success');
    } catch (err) {
      console.error(err);
      showToast(t('admin.designs.error_save'), 'danger');
    }
  };

  const handleSetAsForumDefault = async () => {
    if (!detailThemeValue) return;
    if (forceSnapshot.designForceEnabled && detailThemeValue !== forceSnapshot.defaultDesignId) {
      setConfirmState({
        show: true,
        title: t('admin.designs.force_change_warning_title'),
        message: t('admin.designs.force_change_warning_message'),
        onConfirm: () => { void applyDetailDefault(); },
      });
      return;
    }
    await applyDetailDefault();
  };

  const nameInvalid = nameAttempted && !form.name.trim();
  // Only overwrite-ON fields can block the save: a hidden field's stored
  // value is unused (surface 1 applies instead).
  const saveBlocked = (form.overwriteHeader && fieldValidity.header === false)
    || (form.overwriteFooter && fieldValidity.footer === false)
    || (form.overwriteJs && fieldValidity.js === false);

  // ── Surface 1: default settings (the fallback for every card) ──────────
  // Edits write straight into AdminPage's settings draft (the same pattern
  // as the Settings tab); each spoiler card PATCHes only its own fields via
  // updateSettings. The header/footer previews render through the same
  // RawHtml component as the live header/footer in Layout, so what the
  // admin sees is what visitors get (raw HTML, scripts executing).

  // Per-card save: `patch` holds only this card's fields, so saving one
  // card never sends — or loses — another card's staged edits. `field`
  // adds the HTML validation for the header/footer cards.
  const saveDefaultsCard = async (patch, { field } = {}) => {
    if (field === 'header') {
      const headerError = validateCode('html', settings?.headerHtml || '', t);
      if (headerError || s1Validity.header === false) {
        showToast(t('admin.designs.validation_save_blocked'), 'danger');
        return;
      }
    }
    if (field === 'footer') {
      const footerError = validateCode('html', settings?.customFooterHtml || '', t);
      if (footerError || s1Validity.footer === false) {
        showToast(t('admin.designs.validation_save_blocked'), 'danger');
        return;
      }
    }
    setS1Saving(true);
    try {
      await updateSettings(patch);
      showToast(t('admin.settings.success'), 'success');
    } catch (err) {
      console.error(err);
      showToast(t('admin.settings.error'), 'danger');
    } finally {
      setS1Saving(false);
    }
  };

  const handleUploadSettingsFavicon = async (blob, filename) => {
    const url = await uploadSettingsFavicon(blob, filename);
    if (url) {
      setSettings((prev) => ({ ...prev, faviconUrl: url }));
    }
    return url;
  };

  const handleClearSettingsFavicon = async () => {
    try {
      await updateSettings({ faviconUrl: '' });
      setSettings((prev) => ({ ...prev, faviconUrl: '' }));
    } catch (err) {
      console.error(err);
      showToast(t('admin.settings.error'), 'danger');
    }
  };

  const handleUploadSettingsNavbarLogo = async (blob, filename) => {
    const url = await uploadSettingsNavbarLogo(blob, filename);
    if (url) {
      setSettings((prev) => ({ ...prev, navbarLogoUrl: url }));
    }
    return url;
  };

  const handleClearSettingsNavbarLogo = async () => {
    try {
      await updateSettings({ navbarLogoUrl: '' });
      setSettings((prev) => ({ ...prev, navbarLogoUrl: '' }));
    } catch (err) {
      console.error(err);
      showToast(t('admin.settings.error'), 'danger');
    }
  };

  const handleUploadSettingsSpinner = async (blob, filename) => {
    const url = await uploadSettingsSpinner(blob, filename);
    if (url) {
      setSettings((prev) => ({ ...prev, spinnerUrl: url }));
    }
    return url;
  };

  const handleClearSettingsSpinner = async () => {
    try {
      await updateSettings({ spinnerUrl: '' });
      setSettings((prev) => ({ ...prev, spinnerUrl: '' }));
    } catch (err) {
      console.error(err);
      showToast(t('admin.settings.error'), 'danger');
    }
  };

  const handleUploadSettingsPlaceholder = async (kind, blob, filename) => {
    const url = await uploadIdentityPlaceholder(kind, blob, filename);
    if (url) {
      setSettings((prev) => ({ ...prev, [kind === 'guest' ? 'guestAvatar' : 'noAvatarAvatar']: url }));
    }
    return url;
  };

  const handleResetSettingsPlaceholder = async (kind) => {
    const key = kind === 'guest' ? 'guestAvatar' : 'noAvatarAvatar';
    setS1Saving(true);
    try {
      await updateSettings({ [key]: '' });
      setSettings((prev) => ({ ...prev, [key]: '' }));
      showToast(t('admin.settings.success'), 'success');
    } catch (err) {
      console.error(err);
      showToast(t('admin.settings.error'), 'danger');
    } finally {
      setS1Saving(false);
    }
  };

  // Built-in theme names come from the default-design cards and can change;
  // the dictionary label is the fallback while the cards are loading.
  // Shared with the ProfilePage member picker and the Navbar guest picker
  // (src/utils/defaultDesignPicker.js). Admin selects always show all three
  // keys — a card hidden from the user list stays usable as a base theme,
  // a forum default and a deactivation replacement.
  const builtinThemeLabel = (key) => cardBuiltinThemeLabel(defaultDesigns, t, key);

  // The name of the saved default, for the consent modal: a custom design's
  // name, or the built-in label for a built-in key.
  const savedDefaultDesignName = (() => {
    const savedId = forceSnapshot.defaultDesignId;
    if (!savedId) return '';
    const custom = designs.find((d) => d.id === savedId);
    if (custom) return custom.name;
    return builtinThemeLabel(savedId);
  })();

  // The toggle is disabled while the staged default differs from the saved
  // one (forcing the staged value would force the wrong design), or while
  // no default is saved at all.
  const forceDefaultDirty = (settings?.defaultDesignId || '') !== forceSnapshot.defaultDesignId;
  const forceToggleDisabled = !forceSnapshot.defaultDesignId || forceDefaultDirty;
  const forceToggleHint = !forceSnapshot.defaultDesignId
    ? t('admin.designs.force_hint_choose_default_first')
    : forceDefaultDirty
      ? t('admin.designs.force_hint_save_default_first')
      : '';

  // Built-in card badges ("Default design" + "Built-in"). They float over the
  // cover image (absolute, top-right corner) so the title below takes the full
  // card width; a card without a cover falls back to the header row.
  const renderBuiltinBadges = (card) => (
    <span className="designs-card__badges">
      {settings?.defaultDesignId === card.key && (
        <span className="designs-card__badge designs-card__badge--default">
          {t('admin.designs.default_badge')}
        </span>
      )}
      <span className="designs-card__badge designs-card__badge--builtin">
        {t('admin.designs.builtin_badge')}
      </span>
    </span>
  );

  const renderSurface1 = () => (
    <>
      <p className="ui-form__hint">{t('admin.designs.defaults_desc')}</p>
      {/* Cards exactly like PushSettingsTab: a section is a card, the form
          lives in the card body — and there is no outer .ui-form wrapper
          (the tab itself stacks the cards with its own gap), so no
          ui-form sits inside another ui-form. Each card is a spoiler:
          the title row is always visible, the body opens on demand, and
          the card saves only its own fields. */}
      <SpoilerCard
        id="title"
        title={t('admin.designs.modal_title')}
        open={!!openCards.title}
        onToggle={() => toggleDefaultsCard('title')}
        onSave={() => saveDefaultsCard({ forumName: settings?.forumName || '', navbarLogoUrl: settings?.navbarLogoUrl || '' })}
        saving={s1Saving}
      >
        <div className="ui-form__group">
          <label className="ui-form__label" htmlFor="defaults-forum-title">
            {t('admin.designs.modal_title')}
          </label>
          <input
            id="defaults-forum-title"
            type="text"
            className="ui-form__control"
            value={settings?.forumName || ''}
            onChange={(e) => setSettings((prev) => ({ ...prev, forumName: e.target.value }))}
          />
        </div>
        <div className="ui-form__group">
          <label className="ui-form__label" htmlFor="defaults-navbar-logo">
            {t('admin.designs.modal_navbar_logo')}
          </label>
          <NavbarLogoUploader
            id="defaults-navbar-logo"
            value={settings?.navbarLogoUrl || ''}
            onUpload={handleUploadSettingsNavbarLogo}
            onChange={(url) => setSettings((prev) => ({ ...prev, navbarLogoUrl: url }))}
            onClear={handleClearSettingsNavbarLogo}
            disabled={s1Saving}
          />
        </div>
      </SpoilerCard>

      <SpoilerCard
        id="default-design"
        title={t('admin.designs.default_design')}
        open={!!openCards['default-design']}
        onToggle={() => toggleDefaultsCard('default-design')}
        onSave={() => saveDefaultsCard({
          allowUserCustomDesign: settings?.allowUserCustomDesign ?? true,
          defaultDesignId: settings?.defaultDesignId || '',
        })}
        saving={s1Saving}
      >
        <div className="ui-form__group">
          <label className="ui-switch" htmlFor="defaults-allow-custom">
            <input
              type="checkbox"
              id="defaults-allow-custom"
              className="ui-switch__input"
              checked={settings?.allowUserCustomDesign ?? true}
              onChange={(e) => setSettings((prev) => ({ ...prev, allowUserCustomDesign: e.target.checked }))}
            />
            <span>{t('admin.settings.allow_user_custom_design')}</span>
          </label>
          <div className="ui-form__hint">{t('admin.settings.allow_user_custom_design_help')}</div>
        </div>

        <div className="ui-form__group">
          <label className="ui-form__label" htmlFor="defaults-default-design">
            {t('admin.settings.default_design')}
          </label>
          <select
            id="defaults-default-design"
            className="ui-form__select"
            value={settings?.defaultDesignId || 'dark'}
            onChange={(e) => handleDefaultDesignChange(e.target.value)}
          >
            <optgroup label={t('admin.settings.default_design_builtin')}>
              <option value="dark">{builtinThemeLabel('dark')}</option>
              <option value="light">{builtinThemeLabel('light')}</option>
              <option value="neutral">{builtinThemeLabel('neutral')}</option>
            </optgroup>
            {designs.filter((d) => d.isActive).length > 0 && (
              <optgroup label={t('admin.settings.default_design_custom')}>
                {designs.filter((d) => d.isActive).map((d) => (
                  <option key={d.id} value={d.id}>{d.name}</option>
                ))}
              </optgroup>
            )}
          </select>
          <div className="ui-form__hint">{t('admin.settings.default_design_help')}</div>
        </div>

        <div className="ui-form__group">
          <label className={`ui-switch ${forceToggleDisabled ? 'ui-switch--disabled' : ''}`} htmlFor="defaults-force-design">
            <input
              type="checkbox"
              id="defaults-force-design"
              className="ui-switch__input"
              checked={forceSnapshot.designForceEnabled}
              disabled={forceBusy || forceToggleDisabled}
              onChange={(e) => handleForceToggle(e.target.checked)}
            />
            <span>{t('admin.designs.force_toggle_label')}</span>
          </label>
          <div className="ui-form__hint">{t('admin.designs.force_toggle_help')}</div>
          {forceToggleHint && <div className="ui-form__hint">{forceToggleHint}</div>}
        </div>
      </SpoilerCard>

      <SpoilerCard
        id="header"
        title={t('admin.designs.modal_header')}
        open={!!openCards.header}
        onToggle={() => toggleDefaultsCard('header')}
        onSave={() => saveDefaultsCard({ headerHtml: settings?.headerHtml || '' }, { field: 'header' })}
        saving={s1Saving}
        saveDisabled={s1Validity.header === false}
      >
        <CodeEditorField
          id="defaults-header"
          language="html"
          label={t('admin.designs.modal_header')}
          value={settings?.headerHtml || ''}
          onChange={(val) => setSettings((prev) => ({ ...prev, headerHtml: val }))}
          onValidityChange={setS1ValidityFor('header')}
          previewTarget="settings:header"
          minHeight="120px"
        />
        <div className="ui-form__group">
          <span className="ui-form__label">{t('admin.designs.header_preview')}</span>
          {settings?.headerHtml?.trim() ? (
            <RawHtml className="designs-preview" html={settings.headerHtml} />
          ) : (
            <div className="designs-preview designs-preview--empty">{t('admin.designs.header_preview_empty')}</div>
          )}
        </div>
      </SpoilerCard>

      <SpoilerCard
        id="footer"
        title={t('admin.designs.modal_footer')}
        open={!!openCards.footer}
        onToggle={() => toggleDefaultsCard('footer')}
        onSave={() => saveDefaultsCard({ customFooterHtml: settings?.customFooterHtml || '' }, { field: 'footer' })}
        saving={s1Saving}
        saveDisabled={s1Validity.footer === false}
      >
        <CodeEditorField
          id="defaults-footer"
          language="html"
          label={t('admin.designs.modal_footer')}
          value={settings?.customFooterHtml || ''}
          onChange={(val) => setSettings((prev) => ({ ...prev, customFooterHtml: val }))}
          onValidityChange={setS1ValidityFor('footer')}
          previewTarget="settings:footer"
          minHeight="120px"
        />
        <div className="ui-form__group">
          <span className="ui-form__label">{t('admin.designs.footer_preview')}</span>
          {settings?.customFooterHtml?.trim() ? (
            <RawHtml className="designs-preview" html={settings.customFooterHtml} />
          ) : (
            <div className="designs-preview designs-preview--empty">{t('admin.designs.footer_preview_empty')}</div>
          )}
        </div>
      </SpoilerCard>

      <SpoilerCard
        id="favicon"
        title={t('admin.designs.modal_favicon')}
        open={!!openCards.favicon}
        onToggle={() => toggleDefaultsCard('favicon')}
        onSave={() => saveDefaultsCard({ faviconUrl: settings?.faviconUrl || '' })}
        saving={s1Saving}
      >
        <div className="ui-form__group">
          <label className="ui-form__label" htmlFor="defaults-favicon">
            {t('admin.designs.modal_favicon')}
          </label>
          <FaviconUploader
            id="defaults-favicon"
            value={settings?.faviconUrl || ''}
            onUpload={handleUploadSettingsFavicon}
            onChange={(url) => setSettings((prev) => ({ ...prev, faviconUrl: url }))}
            onClear={handleClearSettingsFavicon}
            disabled={s1Saving}
          />
        </div>
      </SpoilerCard>

      <SpoilerCard
        id="spinner"
        title={t('admin.designs.modal_spinner')}
        open={!!openCards.spinner}
        onToggle={() => toggleDefaultsCard('spinner')}
        onSave={() => saveDefaultsCard({ spinnerUrl: settings?.spinnerUrl || '' })}
        saving={s1Saving}
      >
        <div className="ui-form__group">
          <label className="ui-form__label" htmlFor="defaults-spinner">
            {t('admin.designs.modal_spinner')}
          </label>
          <SpinnerUploader
            id="defaults-spinner"
            value={settings?.spinnerUrl || ''}
            onUpload={handleUploadSettingsSpinner}
            onChange={(url) => setSettings((prev) => ({ ...prev, spinnerUrl: url }))}
            onClear={handleClearSettingsSpinner}
            disabled={s1Saving}
          />
        </div>
      </SpoilerCard>

      <SpoilerCard
        id="placeholders"
        title={t('admin.settings.identity_placeholders')}
        open={!!openCards.placeholders}
        onToggle={() => toggleDefaultsCard('placeholders')}
        onSave={() => saveDefaultsCard({
          noAvatarAvatar: settings?.noAvatarAvatar || '',
          guestAvatar: settings?.guestAvatar || '',
        })}
        saving={s1Saving}
      >
        <div className="ui-form__hint">{t('admin.settings.identity_placeholders_help')}</div>
        <div className="designs-form__row">
          <div className="ui-form__group">
            <label className="ui-form__label" htmlFor="defaults-placeholder-no-avatar">
              {t('admin.settings.placeholder_no_avatar')}
            </label>
            <AvatarUploader
              value={settings?.noAvatarAvatar || ''}
              onChange={(url) => setSettings((prev) => ({ ...prev, noAvatarAvatar: url }))}
              onUpload={(blob, filename) => handleUploadSettingsPlaceholder('no-avatar', blob, filename)}
              allowGifs={settings?.allowGifAvatars !== false}
              size={80}
              canUpload
              disabled={s1Saving}
            />
            {settings?.noAvatarAvatar && (
              <button
                type="button"
                className="ui-btn ui-btn--secondary ui-btn--sm"
                onClick={() => handleResetSettingsPlaceholder('no-avatar')}
                disabled={s1Saving}
              >
                {t('admin.settings.placeholder_reset')}
              </button>
            )}
          </div>
          <div className="ui-form__group">
            <label className="ui-form__label" htmlFor="defaults-placeholder-guest">
              {t('admin.settings.placeholder_guest')}
            </label>
            <AvatarUploader
              value={settings?.guestAvatar || ''}
              onChange={(url) => setSettings((prev) => ({ ...prev, guestAvatar: url }))}
              onUpload={(blob, filename) => handleUploadSettingsPlaceholder('guest', blob, filename)}
              allowGifs={settings?.allowGifAvatars !== false}
              size={80}
              canUpload
              disabled={s1Saving}
            />
            {settings?.guestAvatar && (
              <button
                type="button"
                className="ui-btn ui-btn--secondary ui-btn--sm"
                onClick={() => handleResetSettingsPlaceholder('guest')}
                disabled={s1Saving}
              >
                {t('admin.settings.placeholder_reset')}
              </button>
            )}
          </div>
        </div>
      </SpoilerCard>
  </>
  );

  // D: one component, three pages. `surface` picks which surface this page
  // shows ('defaults' | 'custom' | 'builtin'); 'all' renders everything, as
  // the old single tab did. The edit surface and the confirmation modals are
  // shared by all three pages.
  const surfaceTitle = {
    defaults: t('admin.designs.defaults_title'),
    custom: t('admin.designs.custom_title'),
    builtin: t('admin.designs.default_designs_title'),
    all: t('admin.designs.title'),
  }[surface] || t('admin.designs.title');

  // Title of the detail surface: create, or the design being edited.
  const detailTitle = editingTarget
    ? (isDefaultTarget ? t('admin.designs.modal_edit_default') : t('admin.designs.modal_edit'))
    : t('admin.designs.modal_create');

  return (
    <div className="designs-tab">
      {!showDetail && (
      <>
      <div className="designs-header">
        <h4 className="designs-header__title">
          <Palette size={22} />
          <span>{surfaceTitle}</span>
        </h4>
        {(surface === 'custom' || surface === 'all') && (
          <span className="ui-actions ui-actions--wide designs-header__actions">
            <button
              type="button"
              className="ui-btn ui-btn--outlined"
              onClick={() => importInputRef.current?.click()}
              disabled={importing}
            >
              {importing ? (
                <Loader2 size={18} className="designs-transfer__spinner" aria-hidden="true" />
              ) : (
                <Upload size={18} aria-hidden="true" />
              )}
              <span>{importing ? t('common.loading') : t('admin.designs.import_btn')}</span>
            </button>
            <button
              type="button"
              className="ui-btn ui-btn--primary"
              onClick={() => handleOpenDetail()}
            >
              <PlusCircle size={18} />
              <span>{t('admin.designs.create_btn')}</span>
            </button>
            <input
              id="designs-import-file"
              ref={importInputRef}
              type="file"
              accept=".zip,application/zip"
              className="designs-bg-field__input"
              onChange={handleImportPick}
            />
          </span>
        )}
      </div>

      {(surface === 'defaults' || surface === 'all') && renderSurface1()}

      {/* Surface 2 — custom designs */}
      {(surface === 'custom' || surface === 'all') && (
      <section className="designs-surface" aria-label={t('admin.designs.custom_title')}>
        {designs.length === 0 ? (
          <div className="designs-empty">{t('admin.designs.empty_list')}</div>
        ) : (
          <div className="designs-grid">
            {designs.map((design) => (
              <article
                key={design.id}
                className={`designs-card designs-card--clickable ${!design.isActive ? 'designs-card--inactive' : ''}`}
                onClick={() => handleOpenDetail({ kind: 'custom', id: design.id, card: design })}
              >
                {design.bgDefaultUrl ? (
                  <div className="designs-card__cover">
                    <img
                      src={resolveAvatarUrl(design.bgDefaultUrl)}
                      alt=""
                      className="designs-card__cover-img"
                    />
                  </div>
                ) : null}
                <div className="designs-card__header">
                  <h5 className="designs-card__title">{design.name}</h5>
                  <span
                    className={`designs-card__badge ${
                      design.isActive
                        ? 'designs-card__badge--active'
                        : 'designs-card__badge--inactive'
                    }`}
                  >
                    {design.isActive ? t('admin.designs.active') : t('admin.designs.inactive')}
                  </span>
                </div>

                <p className="designs-card__base">
                  {t('admin.designs.modal_base_theme')}: {builtinThemeLabel(resolveDesignBaseTheme(design, settings))}
                </p>

                <div className="designs-card__actions" onClick={(e) => e.stopPropagation()}>
                  <TooltipTrigger content={design.isActive ? t('admin.designs.deactivate') : t('admin.designs.activate')}><button
 type="button"
 className={`ui-btn ui-btn--ghost ui-btn--icon ${
 design.isActive ? 'ui-btn--deactivate' : 'ui-btn--activate'
 }`}
 onClick={() => toggleActivate(design)}
 
 aria-label={design.isActive ? t('admin.designs.deactivate') : t('admin.designs.activate')}
>
                    {design.isActive ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button></TooltipTrigger>
                  <TooltipTrigger content={t('admin.designs.preview')}><button
 type="button"
 className="ui-btn ui-btn--ghost ui-btn--icon ui-btn--preview"
 onClick={() => handlePreview(design.id)}
 
 aria-label={t('admin.designs.preview')}
>
                    <Palette size={16} />
                  </button></TooltipTrigger>
                  <TooltipTrigger content={t('admin.designs.sandbox')}><button
 type="button"
 className="ui-btn ui-btn--ghost ui-btn--icon ui-btn--preview"
 onClick={() => handleSandbox(design.id)}
 aria-label={t('admin.designs.sandbox')}
>
                    <FlaskConical size={16} />
                  </button></TooltipTrigger>
                  <TooltipTrigger content={t('admin.designs.edit')}><button
 type="button"
 className="ui-btn ui-btn--ghost ui-btn--icon"
 onClick={() => handleOpenDetail({ kind: 'custom', id: design.id, card: design })}
 
 aria-label={t('admin.designs.edit')}
>
                    <Edit2 size={16} />
                  </button></TooltipTrigger>
                  <TooltipTrigger content={t('admin.designs.clone')}><button
 type="button"
 className="ui-btn ui-btn--ghost ui-btn--icon"
 onClick={() => handleClone(design)}
 
 aria-label={t('admin.designs.clone')}
>
                    <Copy size={16} />
                  </button></TooltipTrigger>
                  <TooltipTrigger content={t('admin.designs.export')}><button
 type="button"
 className="ui-btn ui-btn--ghost ui-btn--icon"
 onClick={() => handleExport(design)}
 disabled={exportingId === design.id}
 
 aria-label={t('admin.designs.export')}
>
                    {exportingId === design.id ? (
                      <Loader2 size={16} className="designs-transfer__spinner" aria-hidden="true" />
                    ) : (
                      <Download size={16} aria-hidden="true" />
                    )}
                  </button></TooltipTrigger>
                  <TooltipTrigger content={t('admin.designs.delete')}><button
 type="button"
 className="ui-btn ui-btn--ghost ui-btn--icon ui-btn--danger"
 onClick={() => handleDelete(design)}
 
 aria-label={t('admin.designs.delete')}
>
                    <Trash2 size={16} />
                  </button></TooltipTrigger>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
      )}

      {/* Surface 3 — built-in (default) designs */}
      {(surface === 'builtin' || surface === 'all') && (
      <section className="designs-surface" aria-label={t('admin.designs.default_designs_title')}>
        <p className="ui-form__hint">{t('admin.designs.default_designs_desc')}</p>
        {defaultDesigns.length === 0 ? (
          <div className="designs-empty">{t('admin.designs.empty_default_list')}</div>
        ) : (
          <div className="designs-grid">
            {defaultDesigns.map((card) => (
              <article
                key={card.id || card.key}
                className="designs-card designs-card--clickable"
                onClick={() => handleOpenDetail({ kind: 'default', id: card.id, key: card.key, card })}
              >
                {card.bgDefaultUrl ? (
                  <div className="designs-card__cover">
                    <img
                      src={resolveAvatarUrl(card.bgDefaultUrl)}
                      alt=""
                      className="designs-card__cover-img"
                    />
                    {renderBuiltinBadges(card)}
                  </div>
                ) : null}
                <div className="designs-card__header">
                  <h5 className="designs-card__title">{card.name}</h5>
                  {!card.bgDefaultUrl && renderBuiltinBadges(card)}
                </div>

                <div className="designs-card__actions" onClick={(e) => e.stopPropagation()}>
                  <TooltipTrigger content={t('admin.designs.preview')}><button
 type="button"
 className="ui-btn ui-btn--ghost ui-btn--icon ui-btn--preview"
 onClick={() => handlePreview(card.id)}
 
 aria-label={t('admin.designs.preview')}
>
                    <Palette size={16} />
                  </button></TooltipTrigger>
                  <TooltipTrigger content={t('admin.designs.sandbox')}><button
 type="button"
 className="ui-btn ui-btn--ghost ui-btn--icon ui-btn--preview"
 onClick={() => handleSandbox(card.key || card.id)}
 aria-label={t('admin.designs.sandbox')}
>
                    <FlaskConical size={16} />
                  </button></TooltipTrigger>
                  <TooltipTrigger content={t('admin.designs.edit')}><button
 type="button"
 className="ui-btn ui-btn--ghost ui-btn--icon"
 onClick={() => handleOpenDetail({ kind: 'default', id: card.id, key: card.key, card })}
 
 aria-label={t('admin.designs.edit')}
>
                    <Edit2 size={16} />
                  </button></TooltipTrigger>
                  <label className="ui-switch" htmlFor={`design-show-in-list-${card.id || card.key}`}>
                    <input
                      id={`design-show-in-list-${card.id || card.key}`}
                      type="checkbox"
                      className="ui-switch__input"
                      checked={Boolean(card.showInList)}
                      onChange={() => toggleDefaultShowInList(card)}
                    />
                    <span>{t('admin.designs.modal_show_in_list')}</span>
                  </label>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
      )}
      </>
      )}

      {/* Edit/Create detail surface — a card opens here, not in a modal. */}
      {showDetail && (
      <div className="designs-detail">
        <div className="designs-detail__header">
          <button
            type="button"
            className="ui-btn ui-btn--outlined"
            onClick={handleCloseDetail}
          >
            <ArrowLeft size={18} aria-hidden="true" />
            <span>{t('admin.designs.back_to_list')}</span>
          </button>
          <h4 className="designs-header__title">
            <Palette size={22} />
            <span>{detailTitle}</span>
          </h4>
        </div>
        <section className="designs-surface">
        <form
          className="ui-form"
          onSubmit={(e) => {
            e.preventDefault();
            handleSave();
          }}
        >
          {detailLoading && (
            <ForumSpinner variant="block" labelKey="common.loading" />
          )}
          <section className="designs-detail-section" aria-label={t('admin.designs.section_general')}>
          <h5 className="designs-detail-section__title">{t('admin.designs.section_general')}</h5>
          {!isDefaultTarget && (
            <div className="ui-form__group">
              <label className="ui-form__label" htmlFor="design-base-theme">
                {t('admin.designs.modal_base_theme')}
              </label>
              <select
                id="design-base-theme"
                className="ui-form__select"
                value={form.baseTheme}
                onChange={(e) => setForm({ ...form, baseTheme: e.target.value })}
              >
                <option value="dark">{builtinThemeLabel('dark')}</option>
                <option value="light">{builtinThemeLabel('light')}</option>
                <option value="neutral">{builtinThemeLabel('neutral')}</option>
              </select>
              <div className="ui-form__hint">
                {t('admin.designs.modal_base_theme_help')}
              </div>
            </div>
          )}

          <div className="ui-form__group">
            <label
              className={`ui-switch ${showInListDisabled ? 'ui-switch--disabled' : ''}`}
              htmlFor="show-in-list"
            >
              <input
                type="checkbox"
                id="show-in-list"
                className="ui-switch__input"
                disabled={showInListDisabled}
                checked={showInListDisabled ? false : form.showInList}
                onChange={(e) => setForm({ ...form, showInList: e.target.checked })}
              />
              <span>{t('admin.designs.modal_show_in_list')}</span>
            </label>
            {showInListDisabled && (
              <div className="ui-form__hint">
                {t('admin.designs.show_in_list_disabled_hint')}
              </div>
            )}
          </div>

          <div className="ui-form__group">
            <label className="ui-form__label" htmlFor="design-name">
              {t('admin.designs.modal_name')}
            </label>
            <input
              id="design-name"
              type="text"
              className={`ui-form__control ${nameInvalid ? 'ui-form__control--invalid' : ''}`}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </div>
        </section>

        <section className="designs-detail-section" aria-label={t('admin.designs.background_title')}>
          <details className="designs-bg-section">
            <summary className="designs-bg-section__summary">
              {t('admin.designs.background_title')}
            </summary>
            <div className="designs-bg-section__body">
              <BackgroundUploadField
                id="design-bg-default"
                label={t('admin.designs.background_default')}
                value={form.bgDefaultUrl}
                onUpload={(blob, filename) => handleBackgroundUpload('default', blob, filename)}
                onClear={() => handleBackgroundClear('default')}
              />
              <BackgroundUploadField
                id="design-bg-tablet"
                label={t('admin.designs.background_tablet')}
                value={form.bgTabletUrl}
                onUpload={(blob, filename) => handleBackgroundUpload('tablet', blob, filename)}
                onClear={() => handleBackgroundClear('tablet')}
              />
              <BackgroundUploadField
                id="design-bg-mobile"
                label={t('admin.designs.background_mobile')}
                value={form.bgMobileUrl}
                onUpload={(blob, filename) => handleBackgroundUpload('mobile', blob, filename)}
                onClear={() => handleBackgroundClear('mobile')}
              />
            </div>
          </details>
        </section>

        <section className="designs-detail-section" aria-label={t('admin.designs.section_content')}>
          <h5 className="designs-detail-section__title">{t('admin.designs.section_content')}</h5>
          <OverwriteField
            id="design-overwrite-header"
            label={t('admin.designs.overwrite_header')}
            overwrite={form.overwriteHeader}
            onToggle={(val) => setForm((prev) => ({ ...prev, overwriteHeader: val }))}
          >
            <CodeEditorField
              id="design-header"
              language="html"
              label={t('admin.designs.modal_header')}
              value={form.headerHtml}
              onChange={(val) => setForm((prev) => ({ ...prev, headerHtml: val }))}
              onValidityChange={setValidity('header')}
              previewTarget={editingTarget ? 'design:header' : undefined}
              previewOwner={previewOwner}
              minHeight="120px"
            />
          </OverwriteField>

          <OverwriteField
            id="design-overwrite-footer"
            label={t('admin.designs.overwrite_footer')}
            overwrite={form.overwriteFooter}
            onToggle={(val) => setForm((prev) => ({ ...prev, overwriteFooter: val }))}
          >
            <CodeEditorField
              id="design-footer"
              language="html"
              label={t('admin.designs.modal_footer')}
              value={form.customFooterHtml}
              onChange={(val) => setForm((prev) => ({ ...prev, customFooterHtml: val }))}
              onValidityChange={setValidity('footer')}
              previewTarget={editingTarget ? 'design:footer' : undefined}
              previewOwner={previewOwner}
              minHeight="120px"
            />
          </OverwriteField>

          <OverwriteField
            id="design-overwrite-title"
            label={t('admin.designs.overwrite_title')}
            overwrite={form.overwriteTitle}
            onToggle={(val) => setForm((prev) => ({ ...prev, overwriteTitle: val }))}
          >
            <div className="ui-form__group">
              <label className="ui-form__label" htmlFor="design-forum-title">
                {t('admin.designs.modal_title')}
              </label>
              <input
                id="design-forum-title"
                type="text"
                className="ui-form__control"
                value={form.forumTitle}
                onChange={(e) => setForm({ ...form, forumTitle: e.target.value })}
              />
            </div>
          </OverwriteField>

          <OverwriteField
            id="design-overwrite-favicon"
            label={t('admin.designs.overwrite_favicon')}
            overwrite={form.overwriteFavicon}
            onToggle={(val) => setForm((prev) => ({ ...prev, overwriteFavicon: val }))}
          >
            <div className="ui-form__group">
              <label className="ui-form__label" htmlFor="design-favicon">
                {t('admin.designs.modal_favicon')}
              </label>
              <FaviconUploader
                key={`${editingTarget?.id || editingTarget?.key || 'new'}-${showDetail}`}
                id="design-favicon"
                value={faviconPreview || form.faviconUrl}
                onUpload={handleFaviconUpload}
                onChange={(url) => {
                  if (!url.startsWith('blob:')) {
                    resetFaviconStaging();
                    setForm((prev) => ({ ...prev, faviconUrl: url }));
                  }
                }}
                onClear={() => {
                  resetFaviconStaging();
                  setForm((prev) => ({ ...prev, faviconUrl: '' }));
                }}
              />
            </div>
          </OverwriteField>

          <OverwriteField
            id="design-overwrite-spinner"
            label={t('admin.designs.overwrite_spinner')}
            overwrite={form.overwriteSpinner}
            onToggle={(val) => setForm((prev) => ({ ...prev, overwriteSpinner: val }))}
          >
            <div className="ui-form__group">
              <label className="ui-form__label" htmlFor="design-spinner">
                {t('admin.designs.modal_spinner')}
              </label>
              <SpinnerUploader
                key={`spinner-${editingTarget?.id || editingTarget?.key || 'new'}-${showDetail}`}
                id="design-spinner"
                value={spinnerPreview || form.spinnerUrl}
                onUpload={handleSpinnerUpload}
                onChange={(url) => {
                  if (!url.startsWith('blob:')) {
                    resetSpinnerStaging();
                    setForm((prev) => ({ ...prev, spinnerUrl: url }));
                  }
                }}
                onClear={() => {
                  resetSpinnerStaging();
                  setForm((prev) => ({ ...prev, spinnerUrl: '' }));
                }}
              />
            </div>
          </OverwriteField>

          <OverwriteField
            id="design-overwrite-navbar-logo"
            label={t('admin.designs.overwrite_navbar_logo')}
            overwrite={form.overwriteNavbarLogo}
            onToggle={(val) => setForm((prev) => ({ ...prev, overwriteNavbarLogo: val }))}
          >
            <div className="ui-form__group">
              <label className="ui-form__label" htmlFor="design-navbar-logo">
                {t('admin.designs.modal_navbar_logo')}
              </label>
              <NavbarLogoUploader
                key={`navbar-logo-${editingTarget?.id || editingTarget?.key || 'new'}-${showDetail}`}
                id="design-navbar-logo"
                value={navbarLogoPreview || form.navbarLogoUrl}
                onUpload={handleNavbarLogoUpload}
                onChange={(url) => {
                  if (!url.startsWith('blob:')) {
                    resetNavbarLogoStaging();
                    setForm((prev) => ({ ...prev, navbarLogoUrl: url }));
                  }
                }}
                onClear={() => {
                  resetNavbarLogoStaging();
                  setForm((prev) => ({ ...prev, navbarLogoUrl: '' }));
                }}
              />
            </div>
          </OverwriteField>

          <OverwriteField
            id="design-overwrite-placeholder-no-avatar"
            label={t('admin.designs.overwrite_placeholder_no_avatar')}
            overwrite={form.overwritePlaceholderNoAvatar}
            onToggle={(val) => setForm((prev) => ({ ...prev, overwritePlaceholderNoAvatar: val }))}
          >
            <div className="ui-form__group">
              <label className="ui-form__label" htmlFor="design-placeholder-no-avatar">
                {t('admin.settings.placeholder_no_avatar')}
              </label>
              <AvatarUploader
                value={form.placeholderNoAvatarUrl}
                onChange={(url) => setForm((prev) => ({ ...prev, placeholderNoAvatarUrl: url }))}
                onUpload={(blob, filename) => handlePlaceholderUpload('no-avatar', blob, filename)}
                allowGifs
                size={80}
                canUpload
              />
              {form.placeholderNoAvatarUrl && !form.placeholderNoAvatarUrl.startsWith('blob:') && (
                <button
                  type="button"
                  className="ui-btn ui-btn--secondary ui-btn--sm"
                  onClick={() => handlePlaceholderClear('no-avatar')}
                >
                  {t('admin.settings.placeholder_reset')}
                </button>
              )}
            </div>
          </OverwriteField>

          <OverwriteField
            id="design-overwrite-placeholder-guest"
            label={t('admin.designs.overwrite_placeholder_guest')}
            overwrite={form.overwritePlaceholderGuest}
            onToggle={(val) => setForm((prev) => ({ ...prev, overwritePlaceholderGuest: val }))}
          >
            <div className="ui-form__group">
              <label className="ui-form__label" htmlFor="design-placeholder-guest">
                {t('admin.settings.placeholder_guest')}
              </label>
              <AvatarUploader
                value={form.placeholderGuestUrl}
                onChange={(url) => setForm((prev) => ({ ...prev, placeholderGuestUrl: url }))}
                onUpload={(blob, filename) => handlePlaceholderUpload('guest', blob, filename)}
                allowGifs
                size={80}
                canUpload
              />
              {form.placeholderGuestUrl && !form.placeholderGuestUrl.startsWith('blob:') && (
                <button
                  type="button"
                  className="ui-btn ui-btn--secondary ui-btn--sm"
                  onClick={() => handlePlaceholderClear('guest')}
                >
                  {t('admin.settings.placeholder_reset')}
                </button>
              )}
            </div>
          </OverwriteField>
        </section>

        {!isDefaultTarget && (
          <section className="designs-detail-section" aria-label={t('admin.designs.assigned_designer')}>
            <h5 className="designs-detail-section__title">{t('admin.designs.assigned_designer')}</h5>
            <div className="ui-form__group">
              <label className="ui-form__label" htmlFor="design-assigned-user">
                {t('admin.designs.assigned_designer')}
              </label>
              <UserMultiSelect
                inputId="design-assigned-user"
                placeholder={t('admin.designs.assigned_designer_placeholder')}
                selectedUsers={form.assignedUser ? [form.assignedUser] : []}
                onChange={(users) => {
                  const next = users[users.length - 1] || null;
                  setForm((prev) => ({
                    ...prev,
                    assignedUser: next,
                    assignedUserId: next?.id || '',
                  }));
                }}
                t={t}
              />
              <div className="ui-form__hint">{t('admin.designs.assigned_designer_hint')}</div>
            </div>
          </section>
        )}

        <section className="designs-detail-section" aria-label={t('admin.designs.section_code')}>
          <h5 className="designs-detail-section__title">{t('admin.designs.section_code')}</h5>
          <OverwriteField
            id="design-overwrite-css"
            label={t('admin.designs.overwrite_css')}
            overwrite={form.overwriteCss}
            onToggle={(val) => setForm((prev) => ({ ...prev, overwriteCss: val }))}
          >
            <CodeEditorField
              id="design-css"
              language="css"
              label={t('admin.designs.modal_css')}
              value={form.css}
              onChange={(val) => setForm((prev) => ({ ...prev, css: val }))}
              onValidityChange={setValidity('css')}
              previewTarget={editingTarget ? 'design:css' : undefined}
              previewOwner={previewOwner}
              minHeight="180px"
            />
          </OverwriteField>

          <OverwriteField
            id="design-overwrite-js"
            label={t('admin.designs.overwrite_js')}
            overwrite={form.overwriteJs}
            onToggle={(val) => setForm((prev) => ({ ...prev, overwriteJs: val }))}
          >
            <CodeEditorField
              id="design-js"
              language="javascript"
              label={t('admin.designs.modal_js')}
              value={form.js}
              onChange={(val) => setForm((prev) => ({ ...prev, js: val }))}
              onValidityChange={setValidity('js')}
              previewTarget={editingTarget ? 'design:js' : undefined}
              previewOwner={previewOwner}
              minHeight="120px"
            />
            <div className="ui-form__hint">{t('admin.designs.js_existence_hint')}</div>
          </OverwriteField>
        </section>

        </form>
        </section>
        <div className="designs-detail__actions">
          {editingTarget && (
            <span className="designs-detail__try">
              <button
                type="button"
                className="ui-btn ui-btn--outlined"
                onClick={() => handlePreview(editingTarget.id)}
              >
                {t('admin.designs.preview')}
              </button>
              {canApplyDetailDesign && (
                <>
                  <button
                    type="button"
                    className="ui-btn ui-btn--outlined"
                    onClick={handleSetAsMyTheme}
                  >
                    {t('admin.designs.set_as_my_theme')}
                  </button>
                  <button
                    type="button"
                    className="ui-btn ui-btn--outlined"
                    onClick={handleSetAsForumDefault}
                  >
                    {t('admin.designs.set_as_forum_default')}
                  </button>
                </>
              )}
            </span>
          )}
          <button
            type="button"
            className="ui-btn ui-btn--outlined"
            onClick={handleCloseDetail}
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="ui-btn ui-btn--primary"
            onClick={handleSave}
            disabled={detailLoading || !form.name.trim() || saveBlocked}
          >
            {t('admin.designs.save_btn')}
          </button>
        </div>
      </div>
      )}

      {/* Deactivate Replacement Modal */}
      <ForumModal
        show={deactivateModal.show}
        onHide={() =>
          setDeactivateModal({ show: false, designIdToDeactivate: null, replacementId: '' })
        }
        title={t('admin.designs.confirm_deactivate_title')}
        bodyClassName=""
        footerClassName=""
        footer={
          <>
            <button
              type="button"
              className="ui-btn ui-btn--outline-secondary"
              onClick={() =>
                setDeactivateModal({ show: false, designIdToDeactivate: null, replacementId: '' })
              }
            >
              {t('common.cancel')}
            </button>
            <button
              type="button"
              className="ui-btn ui-btn--primary"
              onClick={handleConfirmDeactivate}
            >
              {t('common.confirm')}
            </button>
          </>
        }
      >
        <div className="designs-deactivate-body">
          <p className="designs-deactivate-body__msg">
            {t('admin.designs.confirm_deactivate_message')}
          </p>
          <div className="ui-form__group">
            <label className="ui-form__label" htmlFor="design-replacement">
              {t('admin.designs.select_replacement')}
            </label>
            <select
              id="design-replacement"
              className="ui-form__select"
              value={deactivateModal.replacementId}
              onChange={(e) =>
                setDeactivateModal({ ...deactivateModal, replacementId: e.target.value })
              }
            >
              <optgroup label={t('admin.settings.default_design_builtin') || 'Built-in Themes'}>
                <option value="dark">{builtinThemeLabel('dark') || 'Dark'}</option>
                <option value="light">{builtinThemeLabel('light') || 'Light'}</option>
                <option value="neutral">{builtinThemeLabel('neutral') || 'Neutral'}</option>
              </optgroup>
              {designs.filter((d) => d.isActive && d.id !== deactivateModal.designIdToDeactivate)
                .length > 0 && (
                <optgroup label={t('admin.settings.default_design_custom') || 'Custom Designs'}>
                  {designs
                    .filter((d) => d.isActive && d.id !== deactivateModal.designIdToDeactivate)
                    .map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                </optgroup>
              )}
            </select>
          </div>
        </div>
      </ForumModal>

      <ConfirmModal
        show={confirmState.show}
        title={confirmState.title}
        message={confirmState.message}
        onConfirm={confirmState.onConfirm}
        onHide={() => setConfirmState((prev) => ({ ...prev, show: false }))}
      />
    </div>
  );
};

export default DesignsTab;
