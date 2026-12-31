import type { TopId } from './tops'

type GatePage = {
  title?: string, message?: string, imageUrl?: string, layout?: string, imagePosition?: string,
  termsHtml?: string, termsUrl?: string, backgroundUrl?: string, customCss?: string,
  customJs?: string, customHtml?: string, showProviders?: boolean, showRegisterLink?: boolean,
  showForgotPassword?: boolean
}

export type CurrencyRead = {
  enabled: boolean
  names: { ru_one: string, ru_few: string, ru_many: string, en_one: string, en_other: string }
  symbol: string, icon_mode: string, icon_position: string, icon_text: string, icon_image: string
  icon_emoji: string, icon_url: string, icon_color: string
  show_in_posts: boolean, show_in_members: boolean, show_in_navbar: boolean
  balance_visibility: string, starting_balance: number, max_transfer_amount: number
  daily_transfer_limit: number, enable_transfers: boolean, enable_shop: boolean, enable_automation: boolean
}

// Explicit write allowlist shared with the read snapshot. Go enforces permissions.
type Editable = {
  forumName: string, headerHtml: string, customFooterHtml: string
  registrationEnabled: boolean, requireApproval: boolean, whitelistMode: boolean, maintenanceMode: boolean
  maxCharsPerPost: number, postsPerPage: number, topicsPerPage: number, maxPostsPerTopic: number
  maxCharactersPerUser: number, enableReputation: boolean, reputationStyle: string
  enableEconomy: boolean, enableRewards: boolean, enableInventory: boolean, enableAchievements: boolean
  enableTopPage: boolean, topPageConfig: { order: TopId[], disabled: TopId[] }, forumTimezone: string
  enableCharacters: boolean, enableDice: boolean, enableReactions: boolean, showGamePostCountInPosts: boolean
  allowGifAvatars: boolean, allowGifInPosts: boolean, allowUserCustomDesign: boolean
  defaultDesignId: string, faviconUrl: string, spinnerUrl: string, navbarLogoUrl: string
  noAvatarAvatar: string, guestAvatar: string, pushEnabled: boolean
  pwaName: string, pwaShortName: string, pwaDescription: string
  pwaIcon192Url: string, pwaIcon512Url: string, pwaIconMaskableUrl: string
  pwaIconAppleTouchUrl: string, pwaIconBadgeUrl: string
  seoNoindex: boolean, metaDescriptionRu: string, metaDescriptionEn: string, metaOgImageUrl: string
  enableGameTopics: boolean, enablePostPremoderation: boolean, enableBlacklist: boolean
  showEditedNote: boolean, showMaintenanceMessage: boolean, maintenanceMessage: { en?: string, ru?: string }
  gatePages: Partial<Record<'default' | 'login' | 'register' | 'pending' | 'maintenance' | 'banned', GatePage>>
}

type ReadOnlyFields = {
  designForceEnabled: boolean, designForceVersion: number, economyCurrency: CurrencyRead
  activeDesign?: object
}
export type GlobalSettings = Editable & ReadOnlyFields
export type SettingsResponse = { settings: GlobalSettings, request_id: string }
export type SettingsDelta = Partial<Omit<Editable, 'topPageConfig'>> & {
  topPageConfig?: Partial<Editable['topPageConfig']>
  llmsTxt?: string
} & { [K in keyof ReadOnlyFields]?: never }
export type EditorResponse = { content: string, isDefault: boolean, default: string, request_id: string }
export type SeoDraft = {
  noindex: boolean, metaRu: string, metaEn: string, ogImage: string
  llmsTxt: string, originalLlms: string | null
}
export type SeoDelta = Pick<SettingsDelta,
  'seoNoindex' | 'metaDescriptionRu' | 'metaDescriptionEn' | 'metaOgImageUrl' | 'llmsTxt'>

// A failed first read publishes defaults. Some server fields do not exist yet.
type ServerOnly = 'enableGameTopics' | 'enablePostPremoderation' | 'enableBlacklist' | 'showEditedNote'
  | 'showMaintenanceMessage' | 'maintenanceMessage' | 'gatePages' | 'economyCurrency' | 'activeDesign'
export type SettingsDefaults = Omit<GlobalSettings, ServerOnly>
export type SettingsSnapshot = SettingsDefaults & Partial<Pick<GlobalSettings, ServerOnly>>
export type SettingsListener = (snapshot: SettingsSnapshot | null) => void
