import edit from '../../backend/internal/platform/pocketbase/testdata/contracts/profile-fields.json'
import mine from '../../backend/internal/platform/pocketbase/testdata/contracts/profile-fields-self.json'
import staffEdits from '../../backend/internal/platform/pocketbase/testdata/contracts/profile-fields-staff-edits.json'
import staff from '../../backend/internal/platform/pocketbase/testdata/contracts/profile-fields-staff.json'
import profile from '../../backend/internal/platform/pocketbase/testdata/contracts/profile-fields-public.json'
import {
  fetchEditableProfileFields, projectEditableFields, projectSavedValues,
  saveMyProfileFieldValues, saveUserProfileFieldValues,
} from '../../src/api/profile-fields.js'
import ProfileFieldValue from '../../src/components/common/ProfileFieldValue.jsx'
import type {
  EditableProfileField, EditProfileFieldsResponse, FieldVisibility, ProfileFieldDefinition,
  ProfileFieldDisplay, ProfileFieldPatch, ProfileFieldWrite, ProfileFieldType, ProfileFieldValues,
  PublicProfileField, SavedProfileFields,
} from '../../src/contracts/profile-fields'

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
type Assert<T extends true> = T
// Imported JSON widens literal strings. Go and Node compare both catalogs and actual field values.
type JsonShape<T> = T extends string ? string : T extends object
  ? { [K in keyof T]: JsonShape<T[K]> } : T
type Success = Omit<typeof edit, 'refused'>
type Row = typeof edit.staff.editable_fields[number]
type View = typeof profile.filled.custom_fields[number]
type Props = Parameters<typeof ProfileFieldValue>[0]
type Saved = typeof staffEdits.clear | typeof staffEdits.empty | typeof mine.save | typeof mine.clear | typeof staff.save
type Patch = Saved | typeof mine.unknown | typeof staff.refused
type Values = Record<string, string>

const saved = projectSavedValues(mine.clear.response)
projectSavedValues(staff.save.response)
projectEditableFields(edit.absent)
declare const field: PublicProfileField
ProfileFieldValue({ field: { ...field, label: field.key } })
ProfileFieldValue({ field: profile.absent.custom_fields[0] })
declare const key: string
const dynamic = saved[key]

export type ProfileFieldChecks = [
  Assert<Equal<ProfileFieldType, 'text' | 'textarea' | 'url' | 'image_url' | 'html'>>,
  Assert<Equal<FieldVisibility, 'all' | 'members' | 'roles'>>,
  Assert<Equal<ProfileFieldDefinition, {
    key: string, type: ProfileFieldType, label: unknown, max_length: number, placeholder: unknown,
    visibility: FieldVisibility, visible_roles: string[], owner_can_edit: boolean
  }>>,
  Assert<Equal<keyof EditableProfileField, keyof Row>>,
  Assert<Equal<keyof PublicProfileField, keyof View>>,
  Assert<Equal<Pick<PublicProfileField, 'sort_order' | 'hide_label_in_posts' | 'css_only_in_posts'>,
    { sort_order: number, hide_label_in_posts: boolean, css_only_in_posts: boolean }>>,
  Assert<Equal<PublicProfileField['key' | 'value'], string>>,
  Assert<Equal<PublicProfileField['label'], unknown>>,
  Assert<Equal<Extract<keyof ProfileFieldDefinition, 'value' | 'can_edit'>, never>>,
  Assert<Equal<EditableProfileField['value'], string>>,
  Assert<Equal<EditableProfileField['can_edit'], boolean>>,
  Assert<Equal<Extract<EditableProfileField, { can_edit: false }>['hidden_reason'], 'deleted'>>,
  Assert<Equal<Extract<EditableProfileField, { can_edit: true }>['hidden_reason'], ''>>,
  Assert<Success[keyof Success] extends JsonShape<EditProfileFieldsResponse> ? true : false>,
  Assert<typeof profile[keyof typeof profile] extends { custom_fields: JsonShape<PublicProfileField>[] } ? true : false>,
  Assert<Equal<EditProfileFieldsResponse, { editable_fields: EditableProfileField[] }>>,
  Assert<Equal<Parameters<typeof projectEditableFields>, [EditProfileFieldsResponse | null]>>,
  Assert<Equal<ReturnType<typeof projectEditableFields>, EditableProfileField[]>>,
  Assert<Equal<typeof fetchEditableProfileFields, (id: string) => Promise<EditableProfileField[]>>>,
  Assert<Equal<ProfileFieldDisplay, Pick<PublicProfileField, 'type' | 'value'> & { label: string }>>,
  Assert<Equal<Props, { field?: ProfileFieldDisplay | null | undefined }>>,
  Assert<Equal<ProfileFieldDisplay['value' | 'label'], string>>,
  Assert<Equal<ProfileFieldDisplay['type'], ProfileFieldType>>,
  Assert<Equal<ProfileFieldValues, Values>>,
  Assert<Equal<typeof dynamic, string | undefined>>,
  Assert<Equal<ProfileFieldPatch, { values: Values }>>,
  Assert<Equal<SavedProfileFields, { values: Values }>>,
  Assert<Equal<ProfileFieldWrite['method'], 'PATCH'>>,
  Assert<Equal<ProfileFieldWrite['body']['values'], Values>>,
  Assert<Patch['body'] extends ProfileFieldWrite['body'] ? true : false>,
  Assert<{ values: Values, definitions: ProfileFieldDefinition[] } extends ProfileFieldWrite['body'] ? false : true>,
  Assert<EditProfileFieldsResponse extends ProfileFieldWrite['body'] ? false : true>,
  Assert<Patch['body'] extends ProfileFieldPatch ? true : false>,
  Assert<Saved['response'] extends SavedProfileFields ? true : false>,
  Assert<Equal<Parameters<typeof projectSavedValues>, [SavedProfileFields | null]>>,
  Assert<Equal<typeof saved, Values>>,
  Assert<Equal<typeof saveMyProfileFieldValues, (values: Values) => Promise<Values>>>,
  Assert<Equal<typeof saveUserProfileFieldValues, (id: string, values: Values) => Promise<Values>>>,
  Assert<Equal<typeof edit.refused, { status: number }>>,
  Assert<Equal<typeof mine.unknown.status | typeof staff.refused.status, number>>,
]
