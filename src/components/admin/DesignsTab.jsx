import React, { useState, useCallback, useRef, useEffect } from 'react';
import { PlusCircle, Edit2, Trash2, Copy, Eye, EyeOff, Palette, Upload, X, Image as ImageIcon, ArrowLeft, Download, Loader2, FlaskConical, Sliders, Layers } from 'lucide-react';
import SpoilerCard from '../common/SpoilerCard';
import ForumModal from '../common/ForumModal';
import ConfirmModal from '../common/ConfirmModal';
import { useI18n } from '../../contexts/I18nProvider';
import { useToast } from '../../contexts/ToastProvider';
import {
  createDesign,
  updateDesign,
  deleteDesign,
  updateDefaultDesign,
  resolveDesignBaseTheme,
  loadDesignForEdit,
  exportDesignZip,
  importDesignZip,
} from '../../api/designs';
import { uploadSettingsFavicon, uploadSettingsSpinner, uploadSettingsNavbarLogo, uploadIdentityPlaceholder, forceDesign, getGlobalSettings, fetchGlobalSettings } from '../../api/admin';
import { clearCodePreview } from '../../utils/codePreview';
import { validateCode } from './codeValidation';
import { resolveAvatarUrl } from '../../api/avatars';
import { builtinThemeLabel as cardBuiltinThemeLabel } from '../../utils/defaultDesignPicker';
import FaviconUploader from './FaviconUploader';
import SpinnerUploader from './SpinnerUploader';
import NavbarLogoUploader from './NavbarLogoUploader';
import AvatarUploader from '../common/AvatarUploader';
import CodeEditorField from './CodeEditorField';
import DesignCardEditor, { DEFAULT_FORM } from '../designs/DesignCardEditor';
import { TooltipTrigger } from '../common/Tooltip';
import RawHtml from '../common/RawHtml';
import ForumSpinner from '../common/ForumSpinner';
import { CustomSelect } from '../common/CustomSelect';
import { useAdminTabRoute } from '../../hooks/useAdminTabRoute';
import AdminTabHeader from './AdminTabHeader';
import './DesignsTab.css';

const MAX_BACKGROUND_BYTES = 10 * 1024 * 1024;
// A transfer ZIP carries up to eight bundled images (three backgrounds at
// 10 MB each plus five 5 MB slots), so the client-side pick ceiling sits at
// the server's own 64 MB upload limit — an oversized file is refused here
// with a clear message instead of a truncated upload.
const MAX_DESIGN_ZIP_BYTES = 64 * 1024 * 1024;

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

  // Деталь дизайна в адресной строке (как табы у админки): ?design=<id|key>
  // рядом с ?tab=. Открытие и закрытие карточки — шаги в истории (push),
  // как переключение таба: Back закрывает карточку, Forward открывает
  // снова, перезагрузка восстанавливает её. Ссылка с параметром открывает
  // ту же карточку напрямую (см. эффект ниже).
  const { searchParams, navigateAdminParams } = useAdminTabRoute();
  const designParam = searchParams.get('design');
  const setDesignParam = useCallback((identity) => {
    navigateAdminParams({ design: identity || null });
  }, [navigateAdminParams]);

  const [showDetail, setShowDetail] = useState(false);
  // { kind: 'custom' | 'default', id, key? } — null when creating a custom design.
  const [editingTarget, setEditingTarget] = useState(null);
  const [s1Validity, setS1Validity] = useState({});
  const setS1ValidityFor = useCallback((field) => (valid) => {
    setS1Validity((prev) => (prev[field] === valid ? prev : { ...prev, [field]: valid }));
  }, []);
  const [s1Saving, setS1Saving] = useState(false);
  // Which Default Settings spoiler cards are open (id -> bool). All start
  // closed: the admin sees every available setting at once and opens only
  // the card they need, instead of scrolling a long page.
  const [openCards, setOpenCards] = useState({});
  const toggleDefaultsCard = useCallback((id) => {
    setOpenCards((prev) => ({ ...prev, [id]: !prev[id] }));
  }, []);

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

  // Opening the detail surface: the tab owns only the identity + URL
  // slug; the full-record load and the form live in DesignCardEditor.
  const handleOpenDetail = (target = null) => {
    setEditingTarget(target);
    setDesignParam(target ? (target.kind === 'default' ? target.key : target.id) : null);
    setShowDetail(true);
  };

  const handleCloseDetail = () => {
    setShowDetail(false);
    setDesignParam(null);
  };

  // Прямая ссылка на карточку: ?design=<id|key> открывает ту же деталь.
  // Ищется в ОБОИХ списках (custom id или default key): ссылка, сделанная на
  // странице Custom Designs, должна открывать карточку и с Built-in, и
  // наоборот. Неизвестный identity молча игнорируется (список покажет себя сам).
  const handleOpenDetailRef = useRef(handleOpenDetail);
  handleOpenDetailRef.current = handleOpenDetail;
  // History navigation drives the detail surface too: Back to a URL
  // without ?design= closes the open card (a create-new form has no
  // editingTarget and is left alone), Forward reopens it via the effect
  // below.
  useEffect(() => {
    if (!designParam && showDetail && editingTarget) {
      setShowDetail(false);
      setEditingTarget(null);
    }
  }, [designParam, showDetail, editingTarget]);
  useEffect(() => {
    if (!designParam) return;
    // Already showing exactly this card (the common open-by-click path).
    if (showDetail && editingTarget
      && (editingTarget.id === designParam || editingTarget.key === designParam)) return;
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

  // The LIVE list card is the activation authority: the list summaries are
  // re-fetched after every mutation, while the form's isActive comes from
  // the session-cached FULL record (loadDesignForEdit), which a card-level
  // activate/deactivate does not necessarily refresh. Reading the gates off
  // the form let an activated card's edit surface keep "show in user
  // selection list" disabled ("will be available after the design is
  // activated") — the badge said Active, the form said otherwise. The gates
  // below therefore read the card the admin sees; they apply to a custom
  // design being edited (a default card is always "active"). (The editing
  // copy of this gate lives in DesignCardEditor now.)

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
      const { id: _id, description: _description, assignedUserIds: _assignedUserIds, assignedUsers: _assignedUsers, assignedToMe: _assignedToMe, ...data } = full;
      await createDesign({
        ...data,
        name: `${data.name} (Copy)`,
        isActive: false,
        showInList: false,
        assignedUserIds: [],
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
      const headerError = validateCode('html', patch.headerHtml ?? settings?.headerHtml ?? '', t);
      if (headerError || s1Validity.header === false) {
        showToast(t('admin.designs.validation_save_blocked'), 'danger');
        return;
      }
    }
    if (field === 'footer') {
      const footerError = validateCode('html', patch.customFooterHtml ?? settings?.customFooterHtml ?? '', t);
      if (footerError || s1Validity.footer === false) {
        showToast(t('admin.designs.validation_save_blocked'), 'danger');
        return;
      }
    }
    setS1Saving(true);
    try {
      await updateSettings(patch);
      // Saved header/footer must win over a stale live preview (it lives
      // in localStorage and survives F5); refetch forces fresh settings.
      if ('headerHtml' in patch) clearCodePreview('settings:header');
      if ('customFooterHtml' in patch) clearCodePreview('settings:footer');
      void fetchGlobalSettings();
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
      {surface === 'all' && (
        <p className="ui-form__hint">{t('admin.designs.defaults_desc')}</p>
      )}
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
        onSave={() => saveDefaultsCard({ forumName: settings?.forumName || '', navbarLogoUrl: settings?.navbarLogoUrl || '', metaDescriptionRu: settings?.metaDescriptionRu || '', metaDescriptionEn: settings?.metaDescriptionEn || '', metaOgImageUrl: settings?.metaOgImageUrl || '' })}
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
          <label className="ui-form__label" htmlFor="defaults-meta-desc-ru">
            {t('admin.designs.meta_description_ru')}
          </label>
          <textarea
            id="defaults-meta-desc-ru"
            className="ui-form__textarea"
            rows={2}
            maxLength={512}
            value={settings?.metaDescriptionRu || ''}
            onChange={(e) => setSettings((prev) => ({ ...prev, metaDescriptionRu: e.target.value }))}
          />
        </div>
        <div className="ui-form__group">
          <label className="ui-form__label" htmlFor="defaults-meta-desc-en">
            {t('admin.designs.meta_description_en')}
          </label>
          <textarea
            id="defaults-meta-desc-en"
            className="ui-form__textarea"
            rows={2}
            maxLength={512}
            value={settings?.metaDescriptionEn || ''}
            onChange={(e) => setSettings((prev) => ({ ...prev, metaDescriptionEn: e.target.value }))}
          />
        </div>
        <div className="ui-form__group">
          <label className="ui-form__label" htmlFor="defaults-meta-og-image">
            {t('admin.designs.meta_og_image')}
          </label>
          <input
            id="defaults-meta-og-image"
            type="text"
            className="ui-form__control"
            value={settings?.metaOgImageUrl || ''}
            onChange={(e) => setSettings((prev) => ({ ...prev, metaOgImageUrl: e.target.value }))}
          />
          <div className="ui-form__hint">{t('admin.designs.meta_help')}</div>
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
          <CustomSelect
            id="defaults-default-design"
            value={settings?.defaultDesignId || 'dark'}
            onChange={(next) => handleDefaultDesignChange(next)}
            ariaLabel={t('admin.settings.default_design')}
            options={[
              {
                group: true,
                label: t('admin.settings.default_design_builtin'),
                options: [
                  { value: 'dark', label: builtinThemeLabel('dark') },
                  { value: 'light', label: builtinThemeLabel('light') },
                  { value: 'neutral', label: builtinThemeLabel('neutral') },
                ],
              },
              ...(designs.filter((d) => d.isActive).length > 0 ? [{
                group: true,
                label: t('admin.settings.default_design_custom'),
                options: designs.filter((d) => d.isActive).map((d) => ({ value: d.id, label: d.name })),
              }] : []),
            ]}
          />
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
          onApplySave={(text) => saveDefaultsCard({ headerHtml: text }, { field: 'header' })}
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
          onApplySave={(text) => saveDefaultsCard({ customFooterHtml: text }, { field: 'footer' })}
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
  // Unified tab header per surface: nav title + nav icon; the existing
  // surface description (defaults / built-in) rides in the header card,
  // and the custom surface's import/create buttons are the actions card.
  // In 'all' mode the descriptions stay as section hints instead (see
  // renderSurface1 / the built-in section), so nothing is duplicated.
  const surfaceHeader = {
    defaults: {
      icon: Sliders,
      title: t('admin.tabs.designs_defaults'),
      description: t('admin.designs.defaults_desc'),
    },
    custom: {
      icon: Palette,
      title: t('admin.tabs.designs_custom'),
      description: t('admin.designs.custom_desc'),
    },
    builtin: {
      icon: Layers,
      title: t('admin.tabs.designs_builtin'),
      description: t('admin.designs.default_designs_desc'),
    },
    all: { icon: Palette, title: t('admin.designs.title') },
  }[surface] || { icon: Palette, title: t('admin.designs.title') };

  return (
    <div className="ui-stack ui-stack--md designs-tab">
      {!showDetail && (
      <>
      <AdminTabHeader
        icon={surfaceHeader.icon}
        title={surfaceHeader.title}
        description={surfaceHeader.description}
        actions={(surface === 'custom' || surface === 'all') ? (
          <>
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
          </>
        ) : undefined}
      />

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
        {surface === 'all' && (
          <p className="ui-form__hint">{t('admin.designs.default_designs_desc')}</p>
        )}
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

      {/* Edit/Create detail surface — the card editor shared with
          the designer hub (H1 extraction; mode 'admin' here). */}
      {showDetail && (
        <DesignCardEditor
          target={editingTarget}
          summary={editingTarget ? (editingTarget.kind === 'default'
            ? defaultDesigns.find((d) => d.key === editingTarget.key) || editingTarget.card
            : designs.find((d) => d.id === editingTarget.id) || editingTarget.card) : null}
          designs={designs}
          defaultDesigns={defaultDesigns}
          settings={settings}
          mode="admin"
          onSaved={() => {
            setShowDetail(false);
            setDesignParam(null);
          }}
          onClose={handleCloseDetail}
          onSetAsForumDefault={async (next, value) => {
            await updateSettings(next);
            setSettings((prev) => ({ ...prev, defaultDesignId: value }));
          }}
        />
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
            <CustomSelect
              id="design-replacement"
              value={deactivateModal.replacementId}
              onChange={(next) =>
                setDeactivateModal({ ...deactivateModal, replacementId: next })
              }
              ariaLabel={t('admin.designs.select_replacement')}
              options={[
                {
                  group: true,
                  label: t('admin.settings.default_design_builtin') || 'Built-in Themes',
                  options: [
                    { value: 'dark', label: builtinThemeLabel('dark') || 'Dark' },
                    { value: 'light', label: builtinThemeLabel('light') || 'Light' },
                    { value: 'neutral', label: builtinThemeLabel('neutral') || 'Neutral' },
                  ],
                },
                ...(designs.filter((d) => d.isActive && d.id !== deactivateModal.designIdToDeactivate).length > 0 ? [{
                  group: true,
                  label: t('admin.settings.default_design_custom') || 'Custom Designs',
                  options: designs
                    .filter((d) => d.isActive && d.id !== deactivateModal.designIdToDeactivate)
                    .map((d) => ({ value: d.id, label: d.name })),
                }] : []),
              ]}
            />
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
