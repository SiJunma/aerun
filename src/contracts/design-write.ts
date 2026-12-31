// Sparse PATCH and form aliases accepted by the existing serializer.
type TextKey = 'name' | 'description' | 'css' | 'js' | 'forum_title' | 'favicon_url' | 'spinner_url'
  | 'navbar_logo_url' | 'header_html' | 'custom_footer_html' | 'base_theme' | 'bg_default_url'
  | 'bg_tablet_url' | 'bg_mobile_url' | 'placeholder_no_avatar_url' | 'placeholder_guest_url'
type Toggle = 'overwrite_header' | 'overwrite_footer' | 'overwrite_title' | 'overwrite_favicon'
  | 'overwrite_spinner' | 'overwrite_navbar_logo' | 'overwrite_css' | 'overwrite_js'
  | 'overwrite_placeholder_no_avatar' | 'overwrite_placeholder_guest'
type Camel<S extends string> = S extends `${infer L}_${infer R}` ? `${L}${Capitalize<Camel<R>>}` : S
export type ToggleMap = { [K in Toggle as Camel<K>]: K }
type Fields = Partial<Record<TextKey, string> & Record<Toggle | 'is_active' | 'show_in_list', boolean>>
type Inputs = Fields & { [K in keyof Fields as Camel<K>]: Fields[K] }
type NoAssignment = {
  assigned_user_ids?: never, assignedUserIds?: never, assigned_users?: never,
  assignedUsers?: never, assigned_to_me?: never, assignedToMe?: never
}
export type DesignerBody = Fields & NoAssignment
export type ManagerBody = Fields & Omit<NoAssignment, 'assigned_user_ids'> & { assigned_user_ids?: string[] }
export type DefaultBody = DesignerBody & { base_theme?: never, is_active?: never }
export type DesignerDraft = Inputs & { assignedUserIds?: never, assigned_user_ids?: never }
export type EditorDraft = Inputs & { assignedUserIds?: string[], assigned_user_ids?: never }
export type DesignDraft = Inputs & { assignedUserIds?: string[], assigned_user_ids?: string[] }

// Mutations on the fresh editor/serializer copies. Node checks the actual deletions.
export type DropAssignment = (draft: EditorDraft) => asserts draft is DesignerDraft
export type DropDefaultFields = (body: ManagerBody) => asserts body is DefaultBody
