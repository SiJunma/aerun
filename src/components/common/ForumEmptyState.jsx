import React from 'react';

/**
 * Shared "nothing here yet" panel.
 *
 * NotificationsPage was the only page that styled its empty state (glass card,
 * line icon, title, supporting line); every other page fell back to a bare
 * muted sentence, which read as broken text rather than an intentional state.
 * One component means every list announces itself the same way.
 *
 * @param {object} props
 * @param {import('lucide-react').LucideIcon} [props.icon]
 * @param {React.ReactNode} props.title
 * @param {React.ReactNode} [props.description]
 * @param {React.ReactNode} [props.action]
 * @param {string} [props.className]
 */
const ForumEmptyState = ({ icon: Icon, title, description, action, className = '' }) => (
  <div className={`ui-empty-state ${className}`.trim()}>
    <div className="ui-empty-state__body">
      {Icon && (
        <div className="ui-empty-state__icon">
          <Icon size={60} strokeWidth={1} />
        </div>
      )}
      {title && <h4 className="ui-empty-state__title">{title}</h4>}
      {description && <p className="ui-empty-state__desc">{description}</p>}
      {action && <div className="ui-empty-state__actions">{action}</div>}
    </div>
  </div>
);

export default ForumEmptyState;