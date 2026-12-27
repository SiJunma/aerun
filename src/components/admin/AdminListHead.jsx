/**
 * The head of an admin list card: the list title on the left, the
 * create action and the view toggle opposite it on the right,
 * directly above the list they belong to. A create button never
 * sits alone in its own card, and every list carries a title.
 */
export default function AdminListHead({ title, action, children }) {
  return (
    <div className="admin-list__head">
      <h3 className="admin-list__title">{title}</h3>
      <div className="admin-section__controls">
        {action}
        {children}
      </div>
    </div>
  );
}
