type Text = { en: string, ru: string }
type Level = {
  level: number, title: Text, description: Text, short_text: Text
  icon: string, image_url: string
}
type Fields = {
  icon: string, image_url: string, color: string, rarity_tier: string, category_id: string
  repeatable: boolean, secret: boolean, leveled: boolean, grant_mode: string
  enabled: boolean, sort_order: number, levels: Level[]
}
export type AwardRead = Fields & {
  id: string, created: string
  title: Partial<Text>, description: Partial<Text>, short_text: Partial<Text>
}

type LevelDraft = {
  titleEn?: string, titleRu?: string, descEn?: string, descRu?: string
  shortEn?: string, shortRu?: string, icon?: string, imageUrl?: string
}
export type AwardDraft = LevelDraft & {
  id?: string, mode?: 'single' | 'leveled' | 'repeatable'
  repeatable?: boolean, leveled?: boolean, secret?: boolean, enabled?: boolean
  color?: string, rarityTier?: string, categoryId?: string, grantMode?: string
  sortOrder?: string | number, levels?: LevelDraft[]
}

type DraftText = { en?: string | undefined, ru?: string | undefined }
export type CreateAwardBody = Fields & {
  id?: never, created?: never
  title: DraftText, description: DraftText, short_text: DraftText
}
// The toggle sends a full replacement just like the edit form.
export type UpdateAwardBody = CreateAwardBody
export type UpdateAwardArgs = Omit<UpdateAwardBody, 'id'> & { id: string }
