import React, { useState, useCallback, useEffect, useRef } from 'react';
import { Palette, ArrowLeft, Image as ImageIcon, Upload, X } from 'lucide-react';
import { useI18n } from '../../contexts/I18nProvider';
import { useToast } from '../../contexts/ToastProvider';
import { useAuth } from '../../contexts/AuthProvider';
import {
  createDesign,
  updateDesign,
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
} from '../../api/designs';
import { getGlobalSettings, fetchGlobalSettings } from '../../api/admin';
import { clearCodePreview } from '../../utils/codePreview';
import { validateCode } from '../admin/codeValidation';
import { resolveAvatarUrl } from '../../api/avatars';
import { builtinThemeLabel as cardBuiltinThemeLabel } from '../../utils/defaultDesignPicker';
import FaviconUploader from '../admin/FaviconUploader';
import SpinnerUploader from '../admin/SpinnerUploader';
import NavbarLogoUploader from '../admin/NavbarLogoUploader';
import AvatarUploader from '../common/AvatarUploader';
import CodeEditorField from '../admin/CodeEditorField';
import UserMultiSelect from '../common/UserMultiSelect';
import { TooltipTrigger } from '../common/Tooltip';
import ForumSpinner from '../common/ForumSpinner';
import { CustomSelect } from '../common/CustomSelect';
import ConfirmModal from '../common/ConfirmModal';
import '../admin/DesignsTab.css';

// The card editor, extracted from DesignsTab (Theme Sandbox S10/H1)
// and shared by the admin DesignsTab and the designer hub (/themes).
// Parameterised by MODE, never forked:
//   - 'admin'    (manage_designs): every field incl. the designer
//                assignment picker; may create and edit default cards.
//   - 'designer' (assigned on the card): the caller's own custom card
//                only — no assignment picker, no forum-default
//                actions, no create/default targets.
// Server gates (S9) stay the authority; the mode only keeps the client
// from offering what the server would refuse. The detail markup,
// classes and ids are identical to the pre-extraction DesignsTab
// surface (parity capture in the H1 report).
//
// Props:
//   target         { kind: 'custom'|'default', id, key? } | null (create)
//   summary        list-summary card for target (activation authority)
//   designs        custom list summaries (replacement options)
//   defaultDesigns built-in summaries (base-theme labels)
//   settings       forum settings snapshot (base-theme fallback)
//   mode           'admin' | 'designer'
//   onSaved        after a successful save (host closes + refreshes)
//   onClose        Back/Cancel (host closes itself)
//   onSetAsForumDefault admin-only: the tab's forum-default writer,
//                called with (nextSettings, value) by the try-row.

export const MAX_BACKGROUND_BYTES = 10 * 1024 * 1024;
// A transfer ZIP carries up to eight bundled images (three backgrounds at
// 10 MB each plus five 5 MB slots), so the client-side pick ceiling sits at
// the server's own 64 MB upload limit — an oversized file is refused here
// with a clear message instead of a truncated upload.
const MAX_DESIGN_ZIP_BYTES = 64 * 1024 * 1024;

// eslint-disable-next-line react-refresh/only-export-components -- shared form defaults for the tab + hub
export const DEFAULT_FORM = {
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
  // Designer assignment (S9): account ids + the picker chip objects.
  assignedUserIds: [],
  assignedUsers: [],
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

const DesignCardEditor = ({
  target,
  summary = null,
  designs = [],
  defaultDesigns = [],
  settings,
  mode = 'admin',
  onSaved,
  onClose,
  onSetAsForumDefault,
}) => {
const isDesignerMode = mode === 'designer';
const { t } = useI18n();
const { showToast } = useToast();
// The forum-settings updater arrives as the `onSetAsForumDefault` prop
// (admin only); the viewer's OWN theme goes through AuthProvider.
const { updateSettings: updateMySettings } = useAuth();
const [detailLoading, setModalLoading] = useState(false);
const openNonceRef = useRef(0);
const savedFieldsRef = useRef({});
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
const setValidity = useCallback((field) => (valid) => {
  setFieldValidity((prev) => (prev[field] === valid ? prev : { ...prev, [field]: valid }));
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
  confirmText: '',
  variant: 'danger',
  onConfirm: () => {},
});
// The saved forum default + force state, read from the shared settings
// cache (the admin "set as forum default" warning). Designer mode
// never reaches these controls and does not subscribe.
const [forceSnapshot, setForceSnapshot] = useState({
  defaultDesignId: '',
  designForceEnabled: false,
  designForceVersion: 0,
});
useEffect(() => {
  if (isDesignerMode) return undefined;
  return getGlobalSettings((data) => {
    if (!data) return;
    setForceSnapshot({
      defaultDesignId: data.defaultDesignId || '',
      designForceEnabled: Boolean(data.designForceEnabled),
      designForceVersion: Number(data.designForceVersion) || 0,
    });
  });
}, [isDesignerMode]);
const handleCloseDetail = () => {
  openNonceRef.current++;
  resetFaviconStaging();
  resetSpinnerStaging();
  resetNavbarLogoStaging();
  resetPendingUploads();
  onClose?.();
};
// The editor mounts already-open: seed the form from the full record
// (the tab-side async open moved here unchanged).
useEffect(() => {
  setNameAttempted(false);
  setFieldValidity({});
  resetFaviconStaging();
  resetSpinnerStaging();
  resetNavbarLogoStaging();
  resetPendingUploads();
  if (!target) {
    setModalLoading(false);
    setForm({ ...DEFAULT_FORM, baseTheme: resolveDesignBaseTheme(null, settings) });
    return undefined;
  }
  const nonce = ++openNonceRef.current;
  setModalLoading(true);
  setForm({ ...DEFAULT_FORM, baseTheme: resolveDesignBaseTheme(target.card || summary, settings) });
  loadDesignForEdit(target.kind, target.kind === 'default' ? target.key : target.id, { summary: target.card || summary, fresh: target.kind !== 'default' })
    .then(({ design }) => {
      if (nonce !== openNonceRef.current) return;
      if (!design) {
        showToast(t('admin.designs.error_save'), 'danger');
        onClose?.();
        return;
      }
      const initial = formFromCard(design);
      savedFieldsRef.current = initial;
      setForm(initial);
    })
    .catch((err) => {
      console.error(err);
      if (nonce !== openNonceRef.current) return;
      showToast(t('admin.designs.error_save'), 'danger');
      onClose?.();
    })
    .finally(() => {
      if (nonce === openNonceRef.current) setModalLoading(false);
    });
  return undefined;
  // eslint-disable-next-line react-hooks/exhaustive-deps
}, []);
const editingTarget = target;
const builtinThemeLabel = (key) => cardBuiltinThemeLabel(defaultDesigns, t, key);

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
  assignedUserIds: card.assignedUserIds || [],
  // Chips come enriched from the card payload (assigned_users); the
  // id-as-nickname map is only a fallback for a payload without it.
  assignedUsers: Array.isArray(card.assignedUsers)
    && card.assignedUsers.length === (card.assignedUserIds || []).length
    && card.assignedUsers.length > 0
    ? card.assignedUsers
    : (card.assignedUserIds || []).map((id) => (
      { id, nickname: id, avatar_url: '' }
    )),
});

const isDefaultTarget = editingTarget?.kind === 'default';

// Живое превью («Применить» в редакторах кода): превью карточки привязано к
// её identity (custom id / default key), превью поверхности 1 — без owner.
// Создаваемая карточка (editingTarget null) превью не публикует: цели нет.
const previewOwner = editingTarget ? (isDefaultTarget ? editingTarget.key : editingTarget.id) : undefined;

// The LIVE list card is the activation authority: the list summaries are
// re-fetched after every mutation, while the form's isActive comes from
// the full record at open (loadDesignForEdit), which a card-level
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

// «Применить» in the code editors saves the code into the card (partial
// PATCH of just that field plus its overwrite flag, so a toggle flipped in
// this form rides along) on top of the live preview CodeEditorField
// publishes to open tabs. Owner decision 2026-12-27: Apply was read as
// saving by everyone, so it saves. Other form fields stay unsaved until
// the main Save.
const handleApplyCode = (field) => async (text) => {
  if (!editingTarget) return;
  const language = field === 'js' ? 'javascript' : field === 'css' ? 'css' : 'html';
  if (language !== 'css' && validateCode(language, text, t)) {
    showToast(t('admin.designs.validation_save_blocked'), 'danger');
    return;
  }
  const payload = {
    css: { css: text, overwriteCss: form.overwriteCss },
    js: { js: text, overwriteJs: form.overwriteJs },
    header: { headerHtml: text, overwriteHeader: form.overwriteHeader },
    footer: { customFooterHtml: text, overwriteFooter: form.overwriteFooter },
  }[field];
  try {
    if (isDefaultTarget) {
      await updateDefaultDesign(editingTarget.key, payload);
    } else {
      await updateDesign(editingTarget.id, payload);
      savedFieldsRef.current = { ...savedFieldsRef.current, ...payload };
    }
    showToast(t('admin.designs.toast_saved'), 'success');
  } catch (err) {
    console.error(err);
    showToast(t('admin.designs.error_save'), 'danger');
  }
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
      const savePayload = {
        ...form,
        name: trimmedName,
        // The live list card is the activation authority (see
        // editingIsActive): never let a stale cached form copy deactivate
        // a design the card shows as active, nor show it in the list
        // while it is not active.
        isActive: editingIsActive,
        showInList: editingIsActive ? Boolean(form.showInList) : false,
      };
      // Designer mode (S10): the assignment itself is admin-only on the
      // server (S9) — a PATCH carrying assigned_user_ids is refused
      // outright, so the field must not ride the save at all. The
      // editor never renders the picker in this mode; dropping the
      // key here keeps the client from offering what the server
      // forbids even if the form state somehow carries it.
      if (isDesignerMode) {
        delete savePayload.assignedUserIds;
      }
      // Leave untouched code and switches alone on a PATCH from a long-lived tab.
      for (const key of ['css', 'js', 'headerHtml', 'customFooterHtml',
        'overwriteCss', 'overwriteJs', 'overwriteHeader', 'overwriteFooter']) {
        if (savePayload[key] === savedFieldsRef.current[key]) delete savePayload[key];
      }
      await updateDesign(editingTarget.id, savePayload);
      savedFieldsRef.current = form;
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
    // A plain Save must win over any live preview left in localStorage:
    // DesignProvider applies preview over saved code, and it survives F5,
    // so without this the just-saved css/js never shows. Clearing also
    // broadcasts to other tabs; refetching settings forces the fresh
    // embedded activeDesign into this tab without a reload.
    for (const target of ['design:css', 'design:js', 'design:header', 'design:footer']) {
      clearCodePreview(target);
    }
    void fetchGlobalSettings();
    resetFaviconStaging();
    resetSpinnerStaging();
    resetNavbarLogoStaging();
    resetPendingUploads();
    showToast(t('admin.designs.toast_saved'), 'success');
    onSaved?.();
  } catch (err) {
    console.error(err);
    showToast(t('admin.designs.error_save'), 'danger');
  }
};

// ── B2: see / apply the design being edited, from the detail surface ────
// The theme value is the built-in key ('dark'/'light'/'neutral') for a
// built-in card and the record id for a custom one. Applying a design only
// makes sense when it can actually render: built-in cards always can, a
// custom design only while it is active (an inactive one falls back to the
// forum default, so offering the buttons would silently do nothing).
const detailThemeValue = isDefaultTarget ? editingTarget?.key : editingTarget?.id;
const canApplyDetailDesign = Boolean(editingTarget) && !detailLoading
  && (isDefaultTarget || editingIsActive);

// "Show in user selection list" is available only for an editing custom
// design that is active (a default design is always selectable; a new
// design has no record yet). While the full record loads the form is
// still DEFAULT_FORM, so the loading window blocks the toggle too —
// flipping it then would be dropped by the load's setForm.
const showInListDisabled = !isDefaultTarget
  && (detailLoading || !editingTarget || !editingIsActive);

// The SAVED listing flag, read off the live list card like activation
// above — the form toggle may carry an unsaved flip, and applying the
// design must not depend on whether the admin remembers to save after.
// A design that is applied while unlisted is invisible in every theme
// picker (the profile select renders blank for a value absent from its
// options), so both apply actions below offer to list it first, in the
// same confirmation, instead of creating that state.
const editingCard = isDefaultTarget
  ? defaultDesigns.find((d) => d.key === editingTarget?.key)
  : designs.find((d) => d.id === editingTarget?.id);
const editingShowInList = Boolean(
  editingCard?.showInList ?? summary?.showInList ?? form.showInList,
);

const listEditingDesign = async () => {
  if (isDefaultTarget) {
    await updateDefaultDesign(editingTarget.key, { showInList: true });
  } else {
    await updateDesign(editingTarget.id, { showInList: true });
  }
  setForm((prev) => ({ ...prev, showInList: true }));
};

const applyMyTheme = async (listFirst) => {
  if (!detailThemeValue) return;
  try {
    if (listFirst) await listEditingDesign();
    await updateMySettings({ theme: detailThemeValue });
    showToast(t('admin.designs.toast_theme_set'), 'success');
  } catch (err) {
    console.error(err);
    showToast(t('admin.designs.error_save'), 'danger');
  }
};

const handleSetAsMyTheme = async () => {
  if (!detailThemeValue) return;
  if (!editingShowInList) {
    setConfirmState({
      show: true,
      title: t('admin.designs.unlisted_apply_title'),
      message: t('admin.designs.unlisted_my_theme_message'),
      confirmText: t('admin.designs.unlisted_apply_confirm'),
      variant: 'primary',
      onConfirm: () => { void applyMyTheme(true); },
    });
    return;
  }
  await applyMyTheme(false);
};

// Same warning as the Default design select: making another design the
// forum default while a force is on turns the force off when the new
// default is saved. Nothing is applied until the admin confirms.
const applyDetailDefault = async (listFirst) => {
  if (!detailThemeValue) return;
  try {
    if (listFirst) await listEditingDesign();
    const next = { ...settings, defaultDesignId: detailThemeValue };
    await onSetAsForumDefault?.(next, detailThemeValue);
    showToast(t('admin.designs.toast_default_set'), 'success');
  } catch (err) {
    console.error(err);
    showToast(t('admin.designs.error_save'), 'danger');
  }
};

const handleSetAsForumDefault = async () => {
  if (!detailThemeValue) return;
  const forceWarning = forceSnapshot.designForceEnabled
    && detailThemeValue !== forceSnapshot.defaultDesignId;
  // One confirmation carries both facts when they coincide — chaining
  // two ConfirmModals would let the first dialog's onHide close the
  // second before the admin ever sees it.
  if (!editingShowInList) {
    setConfirmState({
      show: true,
      title: t('admin.designs.unlisted_apply_title'),
      message: t(forceWarning
        ? 'admin.designs.unlisted_default_force_message'
        : 'admin.designs.unlisted_default_message'),
      confirmText: t('admin.designs.unlisted_apply_confirm'),
      variant: 'primary',
      onConfirm: () => { void applyDetailDefault(true); },
    });
    return;
  }
  if (forceWarning) {
    setConfirmState({
      show: true,
      title: t('admin.designs.force_change_warning_title'),
      message: t('admin.designs.force_change_warning_message'),
      confirmText: '',
      variant: 'danger',
      onConfirm: () => { void applyDetailDefault(false); },
    });
    return;
  }
  await applyDetailDefault(false);
};

const nameInvalid = nameAttempted && !form.name.trim();
// Only overwrite-ON fields can block the save: a hidden field's stored
// value is unused (surface 1 applies instead).
const saveBlocked = (form.overwriteHeader && fieldValidity.header === false)
  || (form.overwriteFooter && fieldValidity.footer === false)
  || (form.overwriteJs && fieldValidity.js === false);

const detailTitle = editingTarget
  ? (isDefaultTarget ? t('admin.designs.modal_edit_default') : t('admin.designs.modal_edit'))
  : t('admin.designs.modal_create');


const handlePreview = (designId) => {
  window.open(`/?preview_design=${designId}`, '_blank');
};

return (
  <>
<div className="ui-stack ui-stack--md designs-detail">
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
        <CustomSelect
          id="design-base-theme"
          value={form.baseTheme}
          onChange={(next) => setForm({ ...form, baseTheme: next })}
          ariaLabel={t('admin.designs.modal_base_theme')}
          options={[
            { value: 'dark', label: builtinThemeLabel('dark') },
            { value: 'light', label: builtinThemeLabel('light') },
            { value: 'neutral', label: builtinThemeLabel('neutral') },
          ]}
        />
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
        onApplySave={editingTarget ? handleApplyCode('header') : undefined}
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
        onApplySave={editingTarget ? handleApplyCode('footer') : undefined}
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
          key={`${editingTarget?.id || editingTarget?.key || 'new'}-`}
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
          key={`spinner-${editingTarget?.id || editingTarget?.key || 'new'}-`}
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
          key={`navbar-logo-${editingTarget?.id || editingTarget?.key || 'new'}-`}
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

  {!isDefaultTarget && !isDesignerMode && (
    <section className="designs-detail-section" aria-label={t('admin.designs.assigned_designer')}>
      <h5 className="designs-detail-section__title">{t('admin.designs.assigned_designer')}</h5>
      <div className="ui-form__group">
        <UserMultiSelect
          inputId="design-assigned-user"
          placeholder={t('admin.designs.assigned_designer_placeholder')}
          selectedUsers={form.assignedUsers}
          onChange={(users) => {
            setForm((prev) => ({
              ...prev,
              assignedUsers: users,
              assignedUserIds: users.map((u) => u.id),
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
        onApplySave={editingTarget ? handleApplyCode('css') : undefined}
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
        onApplySave={editingTarget ? handleApplyCode('js') : undefined}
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
        {canApplyDetailDesign && !isDesignerMode && (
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
  <ConfirmModal
    show={confirmState.show}
    title={confirmState.title}
    message={confirmState.message}
    confirmText={confirmState.confirmText || undefined}
    variant={confirmState.variant}
    onConfirm={confirmState.onConfirm}
    onHide={() => setConfirmState((prev) => ({ ...prev, show: false }))}
  />
  </>
);
};

export default DesignCardEditor;
