import React, { useEffect, useRef, useState } from 'react';
import { Globe } from 'lucide-react';
import { useI18n } from '../../contexts/I18nProvider';
import { useAuth } from '../../contexts/AuthProvider';
import { useToast } from '../../contexts/ToastProvider';
import { fetchAdminLlmsTxt, updateGlobalSettings } from '../../api/admin';
import { seoSettingsPatch } from '../../api/global-settings';
import AdminTabHeader from './AdminTabHeader';

/**
 * Accessibility & SEO (owner, 2026-12-30): every discoverability
 * setting in one third-level Settings tab — the noindex toggle, the
 * meta descriptions / OG image (moved here from the Designs defaults
 * title card) and the admin-owned /llms.txt. One partial
 * global-settings PATCH saves the tab's own keys.
 */
const SeoSettingsTab = () => {
  const { t } = useI18n();
  const { settings, user } = useAuth();
  const { showToast } = useToast();
  const [edits, setEdits] = useState({});
  const [llmsTxt, setLlmsTxt] = useState('');
  const [originalLlms, setOriginalLlms] = useState(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [readingFile, setReadingFile] = useState(false);
  const [saving, setSaving] = useState(false);
  const fileRef = useRef(null);

  const initial = {
    noindex: settings?.seoNoindex ?? true,
    metaRu: settings?.metaDescriptionRu ?? '',
    metaEn: settings?.metaDescriptionEn ?? '',
    ogImage: settings?.metaOgImageUrl ?? '',
  };
  const change = (key, value) => {
    const next = { ...edits, [key]: value };
    if (value === initial[key]) delete next[key];
    setEdits(next);
  };
  const draft = { ...initial, ...edits, llmsTxt, originalLlms };
  const patch = seoSettingsPatch(settings ?? {}, draft);
  const canSave = !saving && !readingFile && Object.keys(patch).length > 0;
  const editorDisabled = originalLlms === null || saving || readingFile;

  useEffect(() => {
    let alive = true;
    fetchAdminLlmsTxt()
      .then((res) => {
        if (!alive) return;
        if (typeof res?.content !== 'string') {
          setLoadFailed(true);
          return;
        }
        setLlmsTxt(res.content);
        setOriginalLlms(res.content);
      })
      .catch(() => { if (alive) setLoadFailed(true); });
    return () => { alive = false; };
  }, [attempt]);

  const onUploadLlms = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || editorDisabled) return;
    setReadingFile(true);
    try {
      setLlmsTxt(await file.text());
    } catch {
      showToast(t('admin.settings.seo_llms_upload_error'), 'danger');
    } finally {
      setReadingFile(false);
    }
  };

  const llmsWarning = llmsTxt.trim() !== ''
    && (!/^#\s/m.test(llmsTxt) || !/\[[^\]]+\]\([^)]+\)/.test(llmsTxt));

  const save = async () => {
    if (!canSave) return;
    setSaving(true);
    try {
      await updateGlobalSettings(patch, user?.uid);
      setEdits({});
      if (patch.llmsTxt !== undefined) {
        const saved = patch.llmsTxt.trim();
        setOriginalLlms(saved);
        setLlmsTxt(saved);
      }
      showToast(t('admin.settings.success'), 'success');
    } catch (err) {
      showToast(err?.message || t('admin.settings.error'), 'danger');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="ui-stack ui-stack--md admin-settings-tab">
      <AdminTabHeader
        icon={Globe}
        title={t('admin.settings.subtab_seo')}
        description={t('admin.settings.seo_desc')}
      />
      <div className="ui-card">
        <div className="ui-card__body">
          <form className="ui-form" onSubmit={(e) => e.preventDefault()}>
            <div className="ui-settings-list">
              <div className="ui-setting">
                <label className="ui-switch" htmlFor="seo-noindex-switch">
                  <input
                    type="checkbox"
                    id="seo-noindex-switch"
                    className="ui-switch__input"
                    disabled={saving}
                    checked={draft.noindex}
                    onChange={(e) => change('noindex', e.target.checked)}
                  />
                  {t('admin.settings.seo_noindex')}
                </label>
                <div className="ui-setting__hint">{t('admin.settings.seo_noindex_help')}</div>
              </div>
              <div className="ui-form__group">
                <label className="ui-form__label" htmlFor="seo-meta-desc-ru">
                  {t('admin.settings.seo_meta_description_ru')}
                </label>
                <textarea
                  id="seo-meta-desc-ru"
                  className="ui-form__textarea"
                  rows={2}
                  maxLength={512}
                  disabled={saving}
                  value={draft.metaRu}
                  onChange={(e) => change('metaRu', e.target.value)}
                />
              </div>
              <div className="ui-form__group">
                <label className="ui-form__label" htmlFor="seo-meta-desc-en">
                  {t('admin.settings.seo_meta_description_en')}
                </label>
                <textarea
                  id="seo-meta-desc-en"
                  className="ui-form__textarea"
                  rows={2}
                  maxLength={512}
                  disabled={saving}
                  value={draft.metaEn}
                  onChange={(e) => change('metaEn', e.target.value)}
                />
              </div>
              <div className="ui-form__group">
                <label className="ui-form__label" htmlFor="seo-meta-og-image">
                  {t('admin.settings.seo_meta_og_image')}
                </label>
                <input
                  id="seo-meta-og-image"
                  type="text"
                  className="ui-form__control"
                  disabled={saving}
                  value={draft.ogImage}
                  onChange={(e) => change('ogImage', e.target.value)}
                />
                <div className="ui-form__hint">{t('admin.settings.seo_meta_help')}</div>
              </div>
              <div className="ui-form__group">
                <label className="ui-form__label" htmlFor="seo-llms-txt">
                  {t('admin.settings.seo_llms_title')}
                </label>
                <textarea
                  id="seo-llms-txt"
                  className="ui-form__textarea"
                  rows={12}
                  maxLength={65536}
                  value={llmsTxt}
                  disabled={editorDisabled}
                  onChange={(e) => setLlmsTxt(e.target.value)}
                  placeholder={t('admin.settings.seo_llms_placeholder')}
                />
                {loadFailed ? (
                  <div className="ui-notice ui-notice--warning" role="alert">
                    {t('admin.settings.seo_llms_load_error')}{' '}
                    <button
                      type="button"
                      className="ui-btn ui-btn--secondary"
                      onClick={() => { setLoadFailed(false); setAttempt((n) => n + 1); }}
                    >
                      {t('admin.settings.seo_llms_retry')}
                    </button>
                  </div>
                ) : (
                  <div className="ui-form__hint">
                    {originalLlms === null ? t('common.loading') : originalLlms === '' && !llmsTxt
                      ? t('admin.settings.seo_llms_default_hint')
                      : t('admin.settings.seo_llms_help')}
                  </div>
                )}
                {llmsWarning && (
                  <div className="ui-notice ui-notice--warning">
                    {t('admin.settings.seo_llms_warning')}
                  </div>
                )}
                <div className="ui-actions">
                  <button
                    type="button"
                    className="ui-btn ui-btn--secondary"
                    disabled={editorDisabled}
                    onClick={() => fileRef.current?.click()}
                  >
                    {t('admin.settings.seo_llms_upload')}
                  </button>
                  <input
                    ref={fileRef}
                    id="seo-llms-file"
                    type="file"
                    accept=".txt,.md,text/plain"
                    hidden
                    disabled={editorDisabled}
                    onChange={onUploadLlms}
                  />
                </div>
              </div>
            </div>
            <div className="ui-actions">
              <button
                type="button"
                className="ui-btn ui-btn--primary admin-btn--wide"
                onClick={save}
                disabled={!canSave}
              >
                {saving ? t('admin.settings.saving') : t('admin.settings.save_btn')}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};

export default SeoSettingsTab;
