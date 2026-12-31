export type EditableTrigger = 'post_created' | 'topic_created'
type Title = { en: string, ru: string }

// Admin projection for object-shaped conditions/rewards. Other JSON stored
// by the server is not validated by the transport or by the editor.
export type RuleRead = {
  readonly id: string
  readonly created: string
  readonly version: number
  readonly moderated: boolean
  readonly trigger: string
  readonly mode: string
  readonly enabled: boolean
  readonly title: Partial<Title>
  readonly conditions: { min_signs?: number, allowed_roles?: string[] } | null
  readonly rewards: { currency_fixed?: number, item_defs?: string[], award_def_id?: string } | null
  readonly cap_total_per_user: number
}
export type EditableRule = RuleRead & { trigger: EditableTrigger, moderated: false }
type Controls = {
  titleEn: string, titleRu: string, trigger: EditableTrigger
  minSigns: number | string, reward: number | string, cap: number | string, enabled: boolean
}
export type NewRuleDraft = Partial<Controls> & { original?: never, id?: never }
export type EditRuleDraft = Controls & { original: EditableRule, id: string }

export type RuleValues = {
  title: Title, trigger: EditableTrigger
  conditions: { min_signs: number }, rewards: { currency_fixed: number }
  cap_total_per_user: number, enabled: boolean
}
export type CreateRuleBody = RuleValues & { mode: 'all', id?: never, version?: never, created?: never }
export type UpdateRuleBody = {
  id?: never, created?: never, version: number
  trigger?: EditableTrigger, enabled?: boolean, cap_total_per_user?: number
  title?: Partial<Title>, conditions?: { min_signs: number }, rewards?: { currency_fixed: number }
}
export type UpdateRuleArgs = Omit<UpdateRuleBody, 'id'> & { id: string }
