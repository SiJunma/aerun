import React, { useState, useEffect, useCallback, useRef } from 'react';
import { TooltipTrigger } from '../common/Tooltip';
import { Mail, Eye, Send, RotateCcw, Save, AlertCircle, CheckCircle2, Code } from 'lucide-react';
import { useI18n } from '../../contexts/I18nProvider';
import { useToast } from '../../contexts/ToastProvider';
import { fetchEmailTemplates, updateEmailWrapper, sendTestEmail } from '../../api/admin';
import ForumModal from '../common/ForumModal';
import ConfirmModal from '../common/ConfirmModal';
import { HtmlEditorField } from './CodeEditorField';
import ForumSpinner from '../common/ForumSpinner';
import AdminTabHeader from './AdminTabHeader';

const EmailTemplatesSettings = ({ forumName }) => {
  const { t } = useI18n();
  const { showToast } = useToast();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  // CodeMirror handle ({ view, state }) from the wrapper editor, so a
  // placeholder tag can be inserted at the cursor instead of appended.
  const wrapperEditorRef = useRef(null);
  const [sendingTest, setSendingTest] = useState(false);
  const [wrapper, setWrapper] = useState('');
  const [isCustom, setIsCustom] = useState(false);
  const [defaultWrapper, setDefaultWrapper] = useState('');
  const [showPreview, setShowPreview] = useState(false);
  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const [fetchError, setFetchError] = useState(null);
  // null until the field reports: a template that was never edited is
  // treated as valid, an HTML error blocks Save like a missing {CONTENT}.
  const [htmlValid, setHtmlValid] = useState(null);
  const handleHtmlValidity = useCallback((valid) => {
    setHtmlValid(valid);
  }, []);

  const loadTemplates = async () => {
    try {
      setLoading(true);
      setFetchError(null);
      const data = await fetchEmailTemplates();
      setWrapper(data.wrapper || '');
      setIsCustom(Boolean(data.is_custom));
      setDefaultWrapper(data.default_wrapper || '');
    } catch (err) {
      console.error('[EmailTemplatesSettings] Failed to fetch templates:', err);
      setFetchError(err.message || 'Failed to load email templates');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadTemplates();
  }, []);

  const hasContentTag = wrapper.includes('{CONTENT}');

  // The editor is CodeMirror now, not a textarea: there is no caret to
  // restore, so a placeholder tag is appended at the end of the wrapper.
  const insertPlaceholder = (tag) => {
    const view = wrapperEditorRef.current?.view;
    if (view) {
      const { from, to } = view.state.selection.main;
      view.dispatch({
        changes: { from, to, insert: tag },
        selection: { anchor: from + tag.length },
      });
      view.focus();
      return;
    }
    setWrapper((prev) => (prev || '') + tag);
  };

  const handleSave = async () => {
    if (!hasContentTag) {
      showToast(t('admin.email_templates.content_required_error'), 'warning');
      return;
    }
    if (htmlValid === false) {
      showToast(t('admin.designs.validation_save_blocked'), 'warning');
      return;
    }
    try {
      setSaving(true);
      const res = await updateEmailWrapper(wrapper);
      setIsCustom(Boolean(res.is_custom));
      showToast(t('admin.email_templates.save_success'), 'success');
    } catch (err) {
      console.error('[handleSave email template]', err);
      showToast(err.message || t('admin.email_templates.save_error'), 'danger');
    } finally {
      setSaving(false);
    }
  };

  const handleResetConfirm = async () => {
    try {
      setSaving(true);
      // Sending an empty string signals a reset on the backend.
      const res = await updateEmailWrapper('');
      setWrapper(res.wrapper || defaultWrapper);
      setIsCustom(false);
      showToast(t('admin.email_templates.save_success'), 'success');
    } catch (err) {
      console.error('[handleResetConfirm email template]', err);
      showToast(err.message || t('admin.email_templates.save_error'), 'danger');
    } finally {
      setSaving(false);
    }
  };

  const handleSendTest = async () => {
    try {
      setSendingTest(true);
      const res = await sendTestEmail();
      const email = res?.sent_to || 'your email';
      showToast(
        t('admin.email_templates.test_sent_success', { email }),
        'success'
      );
    } catch (err) {
      console.error('[handleSendTest]', err);
      showToast(
        err.message || t('admin.email_templates.test_sent_error'),
        'danger'
      );
    } finally {
      setSendingTest(false);
    }
  };

  // Generate preview HTML
  const generatePreviewHtml = () => {
    const title = t('admin.email_templates.sample_title');
    const appName = forumName || 'Aerun Forum';
    const sampleContent = t('admin.email_templates.sample_content');

    return (wrapper || defaultWrapper)
      .replace(/{TITLE}/g, title)
      .replace(/{APP_NAME}/g, appName)
      .replace(/{CONTENT}/g, sampleContent);
  };

  // Unified tab header (AdminTabHeader): title + the one description
  // (the former subtitle). Preview/test/reset/save stay in the editor
  // card's own action row — they act on the form, not the tab.
  const tabHeader = (
    <AdminTabHeader
      icon={Mail}
      title={t('admin.email_templates.title')}
      description={t('admin.email_templates.subtitle')}
    />
  );

  if (loading) {
    return (
      <>
        {tabHeader}
        <div className="ui-card ui-card--spacing">
          <div className="ui-card__body">
            <ForumSpinner variant="block" labelKey="common.loading" />
          </div>
        </div>
      </>
    );
  }

  if (fetchError) {
    return (
      <>
        {tabHeader}
        <div className="ui-card ui-card--spacing">
        <div className="ui-card__body">
          <div className="ui-notice ui-notice--danger admin-email__error">
            <div className="admin-email__error-text">
              <AlertCircle size={18} className="admin-email__error-icon" />
              <span>{fetchError}</span>
            </div>
            <button type="button" className="ui-btn ui-btn--outline-danger ui-btn--sm" onClick={loadTemplates}>
              Retry
            </button>
          </div>
        </div>
        </div>
      </>
    );
  }

  return (
    <>
      {tabHeader}
      <div className="ui-card ui-card--spacing">
        <div className="ui-card__body">
        <div className="admin-email__head">
          <div>
            {isCustom ? (
              <span className="ui-badge ui-badge--inline ui-badge--info admin-email__badge">
                <CheckCircle2 size={12} className="admin-email__badge-icon" />
                {t('admin.email_templates.custom_badge')}
              </span>
            ) : (
              <span className="ui-badge ui-badge--inline ui-badge--secondary admin-email__badge">
                {t('admin.email_templates.default_badge')}
              </span>
            )}
          </div>
        </div>

        {/* Placeholders bar */}
        <div className="admin-email__placeholders">
          <div className="admin-email__placeholders-hint">
            <Code size={15} className="admin-email__placeholders-icon" />
            <span className="admin-email__placeholders-text">
              {t('admin.email_templates.placeholders_hint')}
            </span>
          </div>
          <div className="admin-email__placeholders-tags">
            {['{TITLE}', '{APP_NAME}', '{CONTENT}'].map((tag) => (
              <TooltipTrigger key={tag} content={`Insert ${tag}`}><button
 type="button"
 className="ui-btn ui-btn--outline-secondary admin-email__tag-btn"
 onMouseDown={(e) => e.preventDefault()}
 onClick={() => insertPlaceholder(tag)}>
                + {tag}
              </button></TooltipTrigger>
            ))}
          </div>
        </div>

        {/* Editor — HtmlEditorField (CodeMirror + HTML validation). Go
            directives ({{ .Content }}, {{ .Token }}) are plain text to the
            validator and pass it; the {CONTENT} tag check stays separate. */}
        <div className="admin-email__editor">
          <HtmlEditorField
            ref={wrapperEditorRef}
            id="emailWrapperEditor"
            label={t('admin.email_templates.wrapper_label')}
            value={wrapper}
            onChange={(val) => setWrapper(val)}
            onValidityChange={handleHtmlValidity}
            minHeight="280px"
          />
          {!hasContentTag && (
            <div className="ui-form__error admin-email__editor-error">
              <AlertCircle size={14} className="admin-email__error-icon" />
              {t('admin.email_templates.content_required_error')}
            </div>
          )}
        </div>

        {/* Action Buttons */}
        <div className="admin-email__actions">
          <div className="admin-email__actions-left">
            <button
              type="button"
              className="ui-btn ui-btn--outline-primary ui-btn--sm"
              onClick={() => setShowPreview(true)}
            >
              <Eye size={15} />
              {t('admin.email_templates.preview_btn')}
            </button>
            <button
              type="button"
              className="ui-btn ui-btn--outline-secondary ui-btn--sm"
              onClick={handleSendTest}
              disabled={sendingTest}
            >
              {sendingTest ? (
                <>
                  <ForumSpinner size="sm" />
                  {t('admin.email_templates.sending_test')}
                </>
              ) : (
                <>
                  <Send size={15} />
                  {t('admin.email_templates.send_test_btn')}
                </>
              )}
            </button>
            {isCustom && (
              <button
                type="button"
                className="ui-btn ui-btn--outline-secondary ui-btn--sm"
                onClick={() => setShowResetConfirm(true)}
                disabled={saving}
              >
                <RotateCcw size={15} />
                {t('admin.email_templates.reset_btn')}
              </button>
            )}
          </div>

          <button
            type="button"
            className="ui-btn ui-btn--primary admin-email__save"
            onClick={handleSave}
            disabled={saving || !hasContentTag || htmlValid === false}
          >
            {saving ? (
              <>
                <ForumSpinner size="sm" />
                {t('admin.email_templates.saving')}
              </>
            ) : (
              <>
                <Save size={15} />
                {t('admin.email_templates.save_btn')}
              </>
            )}
          </button>
        </div>
      </div>

      {/* Preview Modal */}
      <ForumModal
        show={showPreview}
        onHide={() => setShowPreview(false)}
        title={t('admin.email_templates.preview_title')}
        size="lg"
        footer={
          <button type="button" className="ui-btn ui-btn--outline-secondary" onClick={() => setShowPreview(false)}>
            {t('common.cancel', 'Close')}
          </button>
        }
      >
<div className="admin-email__preview-frame">
          <iframe
            title="Email Preview"
            srcDoc={generatePreviewHtml()}
            className="admin-email__preview-iframe"
            sandbox="allow-same-origin"
          />
        </div>
      </ForumModal>

      {/* Reset Confirmation Modal */}
      <ConfirmModal
        show={showResetConfirm}
        onHide={() => setShowResetConfirm(false)}
        onConfirm={handleResetConfirm}
        title={t('admin.email_templates.reset_confirm_title')}
        message={t('admin.email_templates.reset_confirm_body')}
        variant="warning"
        confirmText={t('admin.email_templates.reset_btn')}
      />
      </div>
    </>
  );
};

export default EmailTemplatesSettings;
