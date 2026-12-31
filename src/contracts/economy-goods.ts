export type GoodKind = 'profile_field' | 'item' | 'award' | 'nickname_color' | 'mask_slot' | 'nickname_token' | 'status_style'
type Text = { en?: string, ru?: string }

// Only the admin list projection. Older or externally configured kinds are not select options.
export type GoodRead = {
  id: string, title: Text, price: number, kind: string, enabled: boolean
  item_def_id: string, award_def_id: string, definition_unavailable?: true
}

export type GoodDraft = {
  titleEn?: string, titleRu?: string, descEn?: string, descRu?: string
  price?: string, stock?: string, unlimited?: boolean, limit?: string
  kind?: GoodKind, definitionId?: string, fieldKey?: string, fieldValue?: string, styleValue?: string
  tokenKey?: string, sellback?: string, enabled?: boolean
}

// Values before JSON.stringify omits untouched controls.
type DraftText = { en: string | undefined, ru: string | undefined }
type GoodFields = {
  title: DraftText, description: DraftText
  price: number, stock: number, unlimited_stock: boolean, per_user_limit: number
  profile_field_key: string | undefined, profile_field_value: string | undefined
  style_value: string | undefined, token_key: string | undefined
  sellback_price: number, enabled: boolean
}
type ItemLink = { item_def_id: string, award_def_id?: never }
type AwardLink = { award_def_id: string, item_def_id?: never }
export type GoodDelivery =
  | ({ kind: 'item' } & ItemLink)
  | ({ kind: 'award' } & AwardLink)
  | { kind: Exclude<GoodKind, 'item' | 'award'>, item_def_id?: never, award_def_id?: never }

type GoodWrite = GoodFields & GoodDelivery
export type CreateGoodBody = GoodWrite & { id?: never }
type Repair = (ItemLink | AwardLink) & { [K in keyof GoodFields | 'kind']?: never }
export type UpdateGoodBody = CreateGoodBody | (Repair & { id?: never })
export type RepairGoodArgs = Repair & { id: string }
export type UpdateGoodArgs = (GoodWrite & { id: string }) | RepairGoodArgs
