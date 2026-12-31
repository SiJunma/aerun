// Consumed slices of profile_fields.go and profile_fields_commands.go.
// The label and placeholder JSON cells pass through Go without shape validation.
export type ProfileFieldType = 'text' | 'textarea' | 'url' | 'image_url' | 'html'
export type FieldVisibility = 'all' | 'members' | 'roles'
export type ProfileFieldDefinition = {
  key: string
  type: ProfileFieldType
  label: unknown
  max_length: number
  placeholder: unknown
  visibility: FieldVisibility
  visible_roles: string[]
  owner_can_edit: boolean
}

// Only this map has open keys. A missing entry differs from a submitted clear ("").
export type ProfileFieldValues = Record<string, string>
export type ProfileFieldPatch = { values: ProfileFieldValues }
// The transport accepts arbitrary JSON. Keep both PATCH calls on the values side.
export type ProfileFieldWrite = {
  method: 'PATCH'
  body: ProfileFieldPatch & { definitions?: never, editable_fields?: never, custom_fields?: never }
}
export type SavedProfileFields = { values: ProfileFieldValues }

type FieldValue = { value: string }
export type EditableProfileField = ProfileFieldDefinition & FieldValue & (
  | { can_edit: true, hidden_reason: '' }
  | { can_edit: false, hidden_reason: 'deleted' }
)
export type EditProfileFieldsResponse = { editable_fields: EditableProfileField[] }

// The profile and post cards resolve the raw label before rendering.
export type PublicProfileField = Pick<ProfileFieldDefinition, 'key' | 'type' | 'label'> & FieldValue & {
  sort_order: number
  hide_label_in_posts: boolean
  css_only_in_posts: boolean
}
export type ProfileFieldDisplay = Pick<PublicProfileField, 'type' | 'value'> & { label: string }
export type ProfileFieldValueProps = { field?: ProfileFieldDisplay | null | undefined }
