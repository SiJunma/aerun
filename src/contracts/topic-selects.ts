// UI projections shared by the topic editor and its pickers.
export interface SelectedUser {
  id: string
  nickname?: string | undefined
  avatar_url?: string
  role?: string
}

export interface SelectRole {
  id: string
  name: string
}

interface DisplaySettings {
  first_post_pinned: boolean
  show_char_count_chips: boolean
  show_edited_note: boolean
  show_profile_fields: string[]
  forbid_mask_posts: boolean
  forbid_dice: boolean
}

export interface SpecialSettings {
  require_post_approval?: boolean
  allowed_posters_enabled: boolean
  allowed_posters: string[]
  allowed_roles: string[]
  reply_min_chars: number
  reply_max_chars: number
  forbid_delete_posts: boolean
  is_game_topic?: boolean
}

interface Category {
  show_special_settings?: boolean
}

export interface TopicSettingsProps {
  topic: Partial<DisplaySettings & SpecialSettings> & {
    id?: string
    author_id?: string
    author?: { user_id?: string, display_name?: string, avatar_url?: string }
    allowed_posters_users?: SelectedUser[]
    can_edit_special_settings?: boolean
  }
  category?: Category | null
  user?: { uid: string, displayName?: string } | null
  profile?: { nickname?: string, role?: string } | null
  settings?: { enableGameTopics?: boolean, enablePostPremoderation?: boolean }
  hasPermission?: (permission: string, context?: { category: Category | null | undefined }) => boolean
  PERMISSIONS: { EDIT_SELF_TOPIC: string, EDIT_OTHERS_TOPICS: string, MODERATE_CONTENT: string }
  availableProfileFields?: { key: string, label?: string }[]
  isCreate?: boolean
  t: (key: string) => string
}

export interface TopicSettingsHandle {
  collectSettings(): { error: string } | {
    display: DisplaySettings | null
    special: SpecialSettings | null
  }
}
