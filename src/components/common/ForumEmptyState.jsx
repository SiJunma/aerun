import React from 'react';

/**
 * Shared "nothing here yet" panel.
 *
 * NotificationsPage was the only page that styled its empty state (glass card,
 * line icon, title, supporting line); every other page fell back to a bare
 * muted sentence, which read as broken text rather than an intentional state.
 * One component means every list announces itself the same way.
 *
 * @param {React.ComponentType} icon  lucide-react icon rendered at strokeWidth 1
 * @param {string} title              the state itself ("No topics yet")
 * @param {string} description        why it is empty / what happens next
 * @param {React.ReactNode} action    optional call to action
 * @param {string} className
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