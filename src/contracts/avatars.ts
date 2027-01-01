export type Picture = ['file', Blob, string]
export type Delete = { method: 'DELETE', body?: never }
export type Avatar = { avatar_url: string, request_id: string }
export type Hero = { hero_url: string, request_id: string }
export type StaffAvatar = Avatar & { id: string }
export type StaffHero = Hero & { id: string }
export type ProfilePicture = {
  avatar?: string, avatar_url?: string, hero?: string, hero_url?: string
}
