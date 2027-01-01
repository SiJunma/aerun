export type Guest = { id: string, last_seen: string }
export type Member = Guest & { nickname: string, avatar_url: string, role: string }
export type Presence = {
  users: Member[], guests: Guest[], guests_count: number, total_online: number,
  window_seconds: number, guests_degraded?: true
}
export type Status = { ok: boolean, status: string, time: string, presence?: Presence }
export type BeatReply = { ok: boolean, presence?: Presence }
export type MemberBeat = { active_character: string | null, last_active_at: number, focused: boolean }
export type GuestBeat = { guest_id: string, last_active_at: number }
export type Character = { id: string | undefined, name: string, avatar_url: string }
export type CharacterInput = string | { id?: string, _id?: string, name?: string, avatar_url?: string } | null
// The legacy object path still exists in JS. Go only binds an id.
export type Active = string | Character | null
export type ClientBeat = Omit<MemberBeat, 'active_character'> & { active_character: Active }
type Details = { post_count: number, status_line: string, signature: string, active_character: Character | null }
// /status omits these fields. Only the local mapper accepts the extended input.
export type Snapshot = { users: (Member & Partial<Details>)[], guests: Guest[] }
export type Online = Omit<Member, 'last_seen'> & Details & { last_seen: number }
export type Visitor = { id: string, last_seen: number }
export type StatusMap = Record<string, { state: 'online', nickname: string, last_seen: number }>
export type UsersListener = (users: Online[]) => void
export type GuestsListener = (guests: Visitor[]) => void
