export type GoodKind = 'profile_field' | 'item' | 'award' | 'nickname_color' | 'mask_slot' | 'nickname_token' | 'status_style'
type Text = { en?: string, ru?: string }

// Only the admin list projection. Older or externally configured kinds are not select options.
export type GoodRead = {
  id: string, title: Text, price: number, kind: string, enabled: boolean
  item_def_id: string, award_def_id: string
}

export type GoodDraft = {
  titleEn?: string, titleRu?: string, descEn?: string, descRu?: string
  price?: string, stock?: string, unlimited?: boolean, limit?: string
  kind?: GoodKind, fieldKey?: string, fieldValue?: string, styleValue?: string
  tokenKey?: string, sellback?: string, enabled?: boolean
}

// Values before JSON.stringify omits untouched controls.
type DraftText = { en: string | undefined, ru: string | undefined }
export type CreateGoodBody = {
  id?: never
  title: DraftText, description: DraftText
  price: number, stock: number, unlimited_stock: boolean, per_user_limit: number
  kind: GoodKind, profile_field_key: string | undefined, profile_field_value: string | undefined
  style_value: string | undefined, token_key: string | undefined
  sellback_price: number, enabled: boolean
}
export type UpdateGoodBody = CreateGoodBody
export type UpdateGoodArgs = Omit<UpdateGoodBody, 'id'> & { id: string }
