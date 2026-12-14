import React from 'react';
import { ArrowRightLeft } from 'lucide-react';
import ForumModal from '../common/ForumModal';
import Timestamp from '../common/Timestamp';
import { useI18n } from '../../contexts/I18nProvider';

/**
 * AuditDetailsModal renders structured details for an audit log entry
 * according to SPEC_REFACTOR_AUDIT_LOGS.md §3.
 */
export default function AuditDetailsModal({
  show,
  onHide,
  log,
  users = [],
  categories = [],
  currentLang = 'ru',
  isRootAdmin = false,
  auditActionLabel = (act) => act,
}) {
  const { t } = useI18n();

  if (!log) return null;

  const details = log.details || {};
  const actionType = log.action_type || log.actionType || '';

  // Helpers to resolve entities safely
  const resolveUserName = (userId) => {
    if (!userId) return null;
    if (userId === log.performer_id && log.performerNickname) {
      return log.performerNickname;
    }
    const user = users.find((u) => u.id === userId);
    if (user) {
      return user.nickname || (isRootAdmin ? user.email : '***');
    }
    if (log.targetNickname) {
      return log.targetNickname;
    }
    return null;
  };

  const resolveCategoryTitle = (catId) => {
    if (!catId) return null;
    const cat = categories.find((c) => c.id === catId);
    if (!cat) return null;
    if (typeof cat.name === 'object' && cat.name !== null) {
      return cat.name[currentLang] || cat.name.ru || cat.name.en;
    }
    if (typeof cat.title === 'object' && cat.title !== null) {
      return cat.title[currentLang] || cat.title.ru || cat.title.en;
    }
    return cat.name || cat.title || null;
  };

  const renderUserPair = (userId, label, defaultNick) => {
    if (!userId) return null;
    const resolved = defaultNick || resolveUserName(userId);
    return (
      <div className="audit-details__row">
        <span className="audit-details__label">{label}:</span>{' '}
        {resolved ? (
          <span>
            <strong>{resolved}</strong>{' '}
            <span className="audit-details__id">
              ({userId})
            </span>
          </span>
        ) : (
          <span>
            <span className="audit-details__muted-italic">
              {t('admin.audit.details.deleted_account')}
            </span>{' '}
            <span className="audit-details__id">
              ({userId})
            </span>
          </span>
        )}
      </div>
    );
  };

  const renderChangesDiff = (changes) => {
    if (!changes || typeof changes !== 'object') return null;
    const entries = Object.entries(changes);
    if (entries.length === 0) return null;

    return (
      <div className="audit-details__diff-stack">
        <div className="audit-details__section-label">
          {t('admin.audit.details.changes')}
        </div>
        {entries.map(([key, diff]) => {
          const transK = t(`admin.audit.fields.${key}`);
          const fieldLabel = transK === `admin.audit.fields.${key}` ? key : transK;
          const fromVal = diff && typeof diff.from === 'object' && diff.from !== null
            ? JSON.stringify(diff.from)
            : String(diff?.from ?? '');
          const toVal = diff && typeof diff.to === 'object' && diff.to !== null
            ? JSON.stringify(diff.to)
            : String(diff?.to ?? '');

          return (
            <div
              key={key}
              className="audit-details__diff-card"
            >
              <div className="audit-details__diff-field">{fieldLabel}:</div>
              <div className="audit-details__diff-line">
                <span className="audit-details__diff-from">
                  {fromVal || <em className="audit-details__muted">{t('admin.audit.details.empty_value') || 'empty'}</em>}
                </span>
                <ArrowRightLeft size={10} className="audit-details__diff-arrow" />
                <span className="audit-details__diff-to">
                  {toVal || <em className="audit-details__muted">{t('admin.audit.details.empty_value') || 'empty'}</em>}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    );
  };

  // Structured rendering by action type
  const renderStructuredContent = () => {
    // 1. Post Delete (§3.1)
    if (actionType === 'post_delete') {
      const isGuest = details.author_kind === 'guest' || (!details.author_id && details.guest_display_name);
      const catTitle = details.category_title || resolveCategoryTitle(details.category_id);

      return (
        <div className="audit-details__stack">
          {/* Author */}
          {isGuest ? (
            <div className="audit-details__row">
              <span className="audit-details__label">{t('admin.audit.details.author')}:</span>{' '}
              <span>
                {details.guest_display_name || t('admin.audit.details.guest_author')}{' '}
                <span className="audit-details__badge audit-details__badge--secondary audit-details__badge--spaced">
                  {t('admin.audit.details.guest_author')}
                </span>
              </span>
            </div>
          ) : (
            renderUserPair(details.author_id, t('admin.audit.details.author'))
          )}

          {/* Created at */}
          {details.created && (
            <div className="audit-details__row">
              <span className="audit-details__label">{t('admin.audit.details.date')}:</span>{' '}
              <Timestamp date={details.created} />
            </div>
          )}

          {/* Topic */}
          {(details.topic_title || details.topic_id) && (
            <div className="audit-details__row">
              <span className="audit-details__label">{t('admin.audit.details.topic')}:</span>{' '}
              <strong>{details.topic_title || details.topic_id}</strong>
              {details.topic_id && details.topic_title && (
                <span className="audit-details__id audit-details__id--spaced">
                  ({details.topic_id})
                </span>
              )}
            </div>
          )}

          {/* Category */}
          {(catTitle || details.category_id) && (
            <div className="audit-details__row">
              <span className="audit-details__label">{t('admin.audit.details.category')}:</span>{' '}
              <strong>{catTitle || details.category_id}</strong>
              {details.category_id && catTitle && (
                <span className="audit-details__id audit-details__id--spaced">
                  ({details.category_id})
                </span>
              )}
            </div>
          )}

          {/* Deletion context */}
          <div className="audit-details__row">
            <span className="audit-details__label">{t('admin.audit.details.deleted_by')}:</span>{' '}
            <span className="audit-details__badge audit-details__badge--info">
              {details.by_author
                ? t('admin.audit.details.by_author')
                : t('admin.audit.details.by_moderator')}
            </span>
          </div>

          {/* Post Content */}
          {details.content && (
            <div className="audit-details__content-wrap">
              <div className="audit-details__subheading">{t('admin.audit.details.post_content')}:</div>
<div className="audit-details__content audit-details__content--tall">
                {details.content}
              </div>
            </div>
          )}
        </div>
      );
    }

    // 2. Character Masks (§3.2)
    if (actionType === 'character_updated' || actionType === 'character_avatar_changed' || actionType === 'character_created' || actionType === 'character_deleted') {
      return (
        <div className="audit-details__stack">
          {details.name && (
            <div className="audit-details__row">
              <span className="audit-details__label">{t('admin.audit.details.mask')}:</span>{' '}
              <strong>{details.name}</strong>
              {details.target_id && (
                <span className="audit-details__id audit-details__id--spaced">
                  ({details.target_id})
                </span>
              )}
            </div>
          )}
          {renderUserPair(details.owner_id, t('admin.audit.details.owner'))}

          {actionType === 'character_avatar_changed' && (
            <div className="ui-notice ui-notice--success audit-details__avatar-ok">
              ✓ {t('admin.audit.details.avatar_updated')}
            </div>
          )}

          {details.changes && renderChangesDiff(details.changes)}
        </div>
      );
    }

    // 3. User & Identity Management
    if (
      actionType.startsWith('admin_user_') ||
      actionType.startsWith('user_') ||
      actionType === 'user banned' ||
      actionType === 'user unbanned' ||
      actionType === 'user registered' ||
      actionType === 'nickname_change' ||
      actionType === 'profile_edit' ||
      actionType === 'password_change' ||
      actionType === 'email_change' ||
      actionType === 'provider_unlink' ||
      actionType === 'root_transfer'
    ) {
      const targetUserId = details.target_id || details.user_id || details.id;
      return (
        <div className="audit-details__stack">
          {targetUserId && renderUserPair(targetUserId, t('admin.audit.fields.targetId') || 'User')}

          {details.nickname && (
            <div className="audit-details__row audit-details__row--tight">
              <span className="audit-details__label">{t('admin.audit.fields.nickname')}:</span>{' '}
              <strong>{details.nickname}</strong>
            </div>
          )}

          {details.role && (
            <div className="audit-details__row audit-details__row--tight">
              <span className="audit-details__label">{t('admin.audit.fields.roleId')}:</span>{' '}
              <span className="audit-details__badge audit-details__badge--secondary">{details.role}</span>
            </div>
          )}

          {actionType === 'root_transfer' && details.from && details.to && (
            <div className="audit-details__transfer">
              <div>
                <strong>From:</strong> {resolveUserName(details.from) || details.from} ({details.from})
              </div>
              <div>
                <strong>To:</strong> {resolveUserName(details.to) || details.to} ({details.to})
              </div>
            </div>
          )}

          {details.changes && renderChangesDiff(details.changes)}
        </div>
      );
    }

    // 4. Topics & Content Management
    if (actionType.startsWith('topic_') || actionType === 'post_edit' || actionType === 'dm_message_delete' || actionType.startsWith('reputation_')) {
      const catTitle = details.category_title || resolveCategoryTitle(details.category_id);
      return (
        <div className="audit-details__stack">
          {(details.topic_title || details.title) && (
            <div className="audit-details__row audit-details__row--tight">
              <span className="audit-details__label">{t('admin.audit.details.topic')}:</span>{' '}
              <strong>{details.topic_title || details.title}</strong>
              {details.topic_id && (
                <span className="audit-details__id audit-details__id--spaced">
                  ({details.topic_id})
                </span>
              )}
            </div>
          )}

          {(catTitle || details.category_id) && (
            <div className="audit-details__row audit-details__row--tight">
              <span className="audit-details__label">{t('admin.audit.details.category')}:</span>{' '}
              <strong>{catTitle || details.category_id}</strong>
              {details.category_id && catTitle && (
                <span className="audit-details__id audit-details__id--spaced">
                  ({details.category_id})
                </span>
              )}
            </div>
          )}

          {details.author_id && renderUserPair(details.author_id, t('admin.audit.details.author'))}
          {details.target_id && renderUserPair(details.target_id, t('admin.audit.fields.targetId') || 'Target')}

          {details.content && (
            <div className="audit-details__content-wrap">
              <div className="audit-details__subheading">{t('admin.audit.details.post_content')}:</div>
<div className="audit-details__content">
                {details.content}
              </div>
            </div>
          )}

          {details.changes && renderChangesDiff(details.changes)}
        </div>
      );
    }

    // 5. Structure & Settings (Roles, Categories, Groups, Designs, Settings)
    if (
      actionType.startsWith('role_') ||
      actionType.startsWith('category_') ||
      actionType.startsWith('design_') ||
      actionType.startsWith('settings_') ||
      actionType.startsWith('email_template_')
    ) {
      const title = typeof details.name === 'object' && details.name !== null
        ? details.name[currentLang] || details.name.ru || details.name.en
        : typeof details.title === 'object' && details.title !== null
          ? details.title[currentLang] || details.title.ru || details.title.en
          : details.name || details.title;

      return (
        <div className="audit-details__stack">
          {title && (
            <div className="audit-details__row audit-details__row--tight">
              <span className="audit-details__label">{t('admin.audit.fields.name') || 'Name'}:</span>{' '}
              <strong>{title}</strong>
              {details.target_id && (
                <span className="audit-details__id audit-details__id--spaced">
                  ({details.target_id})
                </span>
              )}
            </div>
          )}

          {details.changes && renderChangesDiff(details.changes)}
        </div>
      );
    }

    // 6. Generic Fallback for unknown / future action types
    // TODO: add tailored template for new action_type
    console.warn(`[AuditDetailsModal] Fallback rendering used for action_type: ${actionType}`);

    const entries = Object.entries(details).filter(([, v]) => v !== null && v !== undefined && v !== '');
    if (entries.length === 0) {
      return <div className="audit-details__muted-italic">—</div>;
    }

    return (
      <div className="audit-details__stack">
        {entries.map(([k, v]) => {
          if (k === 'changes' && typeof v === 'object') {
            return <div key={k}>{renderChangesDiff(v)}</div>;
          }

          const transK = t(`admin.audit.fields.${k}`);
          const label = transK === `admin.audit.fields.${k}` ? k : transK;

          // If ID, try to resolve to nickname or title
          let resolvedLabel = null;
          if (typeof v === 'string' && (k.toLowerCase().includes('id') || k.toLowerCase().includes('user'))) {
            resolvedLabel = resolveUserName(v) || resolveCategoryTitle(v);
          }

          return (
            <div key={k} className="audit-details__row audit-details__row--tight">
              <span className="audit-details__label">{label}:</span>{' '}
              {resolvedLabel ? (
                <span>
                  <strong>{resolvedLabel}</strong>{' '}
                  <span className="audit-details__id">
                    ({v})
                  </span>
                </span>
              ) : typeof v === 'object' ? (
                <pre className="audit-details__pre">
                  {JSON.stringify(v, null, 2)}
                </pre>
              ) : (
                <span>{String(v)}</span>
              )}
            </div>
          );
        })}
      </div>
    );
  };

  const performerDisplay = log.performerNickname || resolveUserName(log.performer_id) || 'Unknown User';

  return (
    <ForumModal
      show={show}
      onHide={onHide}
      title={t('admin.audit.table_details')}
      bodyClassName="audit-details__body"
    >
      <div className="audit-details">
        {/* Unified Header */}
<div className="audit-details__panel">
          <div className="audit-details__head-row">
            <div>
              <span className="audit-badge">{auditActionLabel(log.action_type)}</span>
            </div>
            <div className="audit-details__head-time">
              {log.created_at ? <Timestamp date={log.created_at} /> : '...'}
            </div>
          </div>
          <div>
<div className="audit-details__section-label">
              {t('admin.audit.details.performer')}
            </div>
            <div className="audit-details__performer">{performerDisplay}</div>
<div className="audit-details__id">
              ID: {log.performer_id}
            </div>
          </div>
        </div>

        {/* Structured Body */}
<div className="audit-details__panel">
          {renderStructuredContent()}
        </div>

        {/* Footer info: Log ID */}
<div className="audit-details__log-id">
          {t('admin.audit.details.log_id') || 'Log ID'}: {log.id}
        </div>
      </div>
    </ForumModal>
  );
}

