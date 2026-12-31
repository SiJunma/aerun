import type { CurrencyRead, GlobalSettings } from './global-settings'

export type SystemKey = 'enableEconomy' | 'enableRewards' | 'enableInventory' | 'enableAchievements'
export type SystemsRead = Pick<GlobalSettings, SystemKey>
export type SystemDraft = { key: SystemKey, next: boolean }
export type SystemDelta = Partial<SystemsRead> & { [K in Exclude<keyof GlobalSettings, SystemKey>]?: never }

export type CurrencyResponse = { settings: CurrencyRead, request_id: string }
// Old snapshots may only supply symbol, icon_emoji or icon_url.
export type CurrencyInput = Partial<Omit<CurrencyRead, 'names'>> & { names?: Partial<CurrencyRead['names']> }
type Fields = {
  name_ru_one: string, name_ru_few: string, name_ru_many: string, name_en_one: string, name_en_other: string
  icon_mode: 'text' | 'image', icon_position: 'before' | 'after', icon_text: string, icon_image: string
  show_in_posts: boolean, show_in_members: boolean, show_in_navbar: boolean, balance_visibility: string
  enable_transfers: boolean, enable_shop: boolean, enable_automation: boolean
}
type Amounts<T> = { starting_balance: T, max_transfer_amount: T, daily_transfer_limit: T }
export type CurrencyDraft = Fields & Amounts<string | number>
// Normalize input values before comparing the draft with the saved snapshot.
export type CurrencyBody = Fields & Amounts<number>
export type CurrencyDelta = Partial<CurrencyBody> & { names?: never, enabled?: never }
