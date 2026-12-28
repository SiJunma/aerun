import React, { useCallback, useMemo, useState } from 'react';
import { DoorOpen } from 'lucide-react';
import { useI18n } from '../../contexts/I18nProvider';
import { useToast } from '../../contexts/ToastProvider';
import { useAuth } from '../../contexts/AuthProvider';
import { updateGlobalSettings, uploadGateImage } from '../../api/admin';
import { validateCode } from './codeValidation';
import ForumSpinner from '../common/ForumSpinner';
import GatePageCard from './GatePageCard';
import { clearCodePreview } from '../../utils/codePreview';
import AdminTabHeader from './AdminTabHeader';

// GatePagesSettings — the gate-page customisation editor (Sprint 4 step 4).
//
// One spoiler card per gate page (login, register, pending, maintenance,
// banned) PLUS a shared-defaults card on top: the `default` pseudo-page is
// the ONE source every page inherits from, and each page card holds only
// its own overrides (an empty field inherits the default — the same chain
// resolveActiveDesign applies to custom design cards). Each card edits
// ONLY its own slice of the gatePages config and saves that slice (the
// server validates the whole payload on write). Image paths enter the
// config ONLY from the upload response — there is deliberately no URL
// text field for imageUrl/backgroundUrl (plan step 3: "the path in the
// config comes only from the server's answer, never from manual URL
// entry").
//
// Preview in v1: save, then open the page in a private/incognito window
// as a guest — the hint under the editor says exactly that. No
// draft/preview mode in v1 (out of scope, plan §«Вне скоупа»).

const GATE_PAGES = ['login', 'register', 'pending', 'maintenance', 'banned'];
const GATE_DEFAULT_KEY = 'default';

const EMPTY_PAGE = {
  title: '',
  message: '',
  imageUrl: '',
  layout: '',
  imagePosition: '',
  termsHtml: '',
  termsUrl: '',
  backgroundUrl: '',
  customCss: '',
  customJs: '',
  customHtml: '',
  showProviders: true,
  showRegisterLink: true,
  showForgotPassword: true,
};

function normalisePage(raw) {
  const page = { ...EMPTY_PAGE, ...(raw || {}) };
  for (const key of Object.keys(EMPTY_PAGE)) {
    if (page[key] === undefined || page[key] === null) {
      page[key] = EMPTY_PAGE[key];
    }
  }
  return page;
}

export default function GatePagesSettings() {
  const { t } = useI18n();
  const { showToast } = useToast();
  const { settings } = useAuth();

  const [openCards, setOpenCards] = useState({ default: true, login: true });
  const [drafts, setDrafts] = useState(null);
  const [savingPage, setSavingPage] = useState(null);
  const [uploading, setUploading] = useState(null);
  const [validity, setValidity] = useState({});

  const current = useMemo(() => {
    const fromSettings = settings?.gatePages || {};
    const out = {};
    out[GATE_DEFAULT_KEY] = normalisePage(fromSettings[GATE_DEFAULT_KEY]);
    for (const page of GATE_PAGES) {
      out[page] = normalisePage(fromSettings[page]);
    }
    return out;
  }, [settings?.gatePages]);

  const pages = drafts || current;

  const toggleCard = useCallback((id) => {
    setOpenCards((prev) => ({ ...prev, [id]: !prev[id] }));
  }, []);

  const setField = useCallback((page, field, value) => {
    setDrafts((prev) => {
      const base = prev || current;
      return { ...base, [page]: { ...base[page], [field]: value } };
    });
  }, [current]);

  const handleUpload = useCallback(async (page, field, file) => {
    if (!file) return;
    setUploading(`${page}:${field}`);
    try {
      const slot = field === 'backgroundUrl' ? 'background' : 'image';
      const path = await uploadGateImage(file, file.name || 'gate.png', page, slot);
      if (path) {
        setField(page, field, path);
        showToast(t('gate_pages_settings.upload_done'), 'success');
      }
    } catch (err) {
      showToast(err?.message || t('gate_pages_settings.upload_failed'), 'danger');
    } finally {
      setUploading(null);
    }
  }, [setField, showToast, t]);

  const handleSavePage = useCallback(async (page) => {
    const draft = (drafts || current)[page];
    const anyInvalid = Object.entries(validity).some(
      ([key, ok]) => key.startsWith(`${page}:`) && !ok,
    );
    if (anyInvalid) {
      showToast(t('gate_pages_settings.invalid_code'), 'danger');
      return;
    }
    setSavingPage(page);
    try {
      const merged = { ...(settings?.gatePages || {}), [page]: draft };
      await updateGlobalSettings({ gatePages: merged });
      // Saved code wins over a stale live preview (localStorage, survives F5).
      for (const kind of ['css', 'js', 'html']) clearCodePreview(`gate:${page}:${kind}`);
      setDrafts(null);
      showToast(t('gate_pages_settings.saved'), 'success');
    } catch (err) {
      showToast(err?.message || t('gate_pages_settings.save_failed'), 'danger');
    } finally {
      setSavingPage(null);
    }
  }, [current, drafts, settings?.gatePages, showToast, t, validity]);

  // «Применить» in a code editor saves just that field into the saved
  // config (other draft edits on the card stay unsaved), on top of the
  // live preview CodeEditorField publishes to open tabs.
  const handleApplyCode = useCallback(async (page, field, text) => {
    const language = field === 'customJs' ? 'javascript' : field === 'customCss' ? 'css' : 'html';
    if (language !== 'css' && validateCode(language, text, t)) {
      showToast(t('gate_pages_settings.invalid_code'), 'danger');
      return;
    }
    try {
      const saved = settings?.gatePages || {};
      const merged = {
        ...saved,
        [page]: { ...normalisePage(saved[page]), [field]: text },
      };
      await updateGlobalSettings({ gatePages: merged });
      showToast(t('gate_pages_settings.saved'), 'success');
    } catch (err) {
      showToast(err?.message || t('gate_pages_settings.save_failed'), 'danger');
    }
  }, [settings?.gatePages, showToast, t]);

  const renderImageField = (page, field) => {
    const value = pages[page]?.[field] || '';
    const busy = uploading === `${page}:${field}`;
    return (
      <div className="ui-form__group">
        <span className="ui-form__label">{t(`gate_pages_settings.${field}`)}</span>
        <div className="gate-pages-upload-row">
          {value && <img className="gate-pages-thumb" src={value} alt="" />}
          <label className="ui-btn ui-btn--outline-secondary" htmlFor={`gate-image-${page}-${field}`}>
            {busy ? <ForumSpinner size="sm" /> : t('gate_pages_settings.upload_image')}
            <input
              id={`gate-image-${page}-${field}`}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              className="gate-pages-file-input"
              onChange={(event) => handleUpload(page, field, event.target.files?.[0])}
            />
          </label>
          {value && (
            <button type="button" className="ui-btn ui-btn--outline-danger" onClick={() => setField(page, field, '')}>
              {t('gate_pages_settings.clear_image')}
            </button>
          )}
        </div>
      </div>
    );
  };

  const handleValidity = useCallback((page, field, ok) => {
    setValidity((prev) => ({ ...prev, [`${page}:${field}`]: ok }));
  }, []);

  return (
    <>
      <AdminTabHeader
        icon={DoorOpen}
        title={t('gate_pages_settings.tab_title')}
        description={t('gate_pages_settings.preview_hint')}
      />
      <div className="ui-card gate-pages-settings">
        <div className="ui-card__body">
        <div className="ui-stack ui-stack--cards">
          <GatePageCard
            key={GATE_DEFAULT_KEY}
            page={GATE_DEFAULT_KEY}
            isDefault
            draft={pages[GATE_DEFAULT_KEY]}
            open={Boolean(openCards[GATE_DEFAULT_KEY])}
            onToggle={() => toggleCard(GATE_DEFAULT_KEY)}
            onSave={() => handleSavePage(GATE_DEFAULT_KEY)}
            saving={savingPage === GATE_DEFAULT_KEY}
            onFieldChange={setField}
            onValidityChange={handleValidity}
            onApplyCode={handleApplyCode}
            renderImageField={renderImageField}
          />
          {GATE_PAGES.map((page) => (
            <GatePageCard
              key={page}
              page={page}
              draft={pages[page]}
              open={Boolean(openCards[page])}
              onToggle={() => toggleCard(page)}
              onSave={() => handleSavePage(page)}
              saving={savingPage === page}
              onFieldChange={setField}
              onValidityChange={handleValidity}
              onApplyCode={handleApplyCode}
              renderImageField={renderImageField}
            />
          ))}
        </div>
      </div>
      </div>
    </>
  );
}
