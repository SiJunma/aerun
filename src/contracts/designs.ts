// Only the fields needed to distinguish the two GET projections.
export type AssignedUser = { id: string, nickname: string, avatar_url: string }

type PublicAssignment = {
  assigned_to_me?: boolean
  assigned_user_ids?: never
  assigned_users?: never
}
export type DesignSummary = PublicAssignment & {
  id: string, name: string, base_theme: string, bg_default_url: string
  is_active: boolean, show_in_list: boolean, css?: never, js?: never
}
export type DesignList = { items: DesignSummary[] }
type Detail = { id: string, css: string, js: string }
export type PublicDesignDetail = Detail & PublicAssignment
export type ManagerDesignDetail = Detail & {
  assigned_to_me: boolean
  assigned_user_ids: string[]
  assigned_users: AssignedUser[]
}

export type AssignmentForm = { assignedUserIds: string[], assignedUsers: AssignedUser[] }
export type DesignAssignment = AssignmentForm & { assignedToMe: boolean }
export type PreEnrichmentCache = {
  assignedUserIds: string[], assignedUsers?: never, assignedToMe?: boolean
}

// Keep wire and session keys mutually exclusive, including through variables.
type Wire = DesignSummary | PublicDesignDetail | ManagerDesignDetail
export type AssignmentInput =
  | (Wire & { [K in keyof DesignAssignment]?: never })
  | ((PreEnrichmentCache | DesignAssignment) & { [K in keyof PublicAssignment]?: never })
