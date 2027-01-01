export type MaskBody = { name: string, status_line: string, signature: string }
export type Draft = Partial<MaskBody> & { avatar_url?: string }
export type Mask = MaskBody & {
  id: string, owner_id: string, avatar_url: string, created: string, updated: string
}
export type Remove = { method: 'DELETE', body?: never }
export type Removed = { ok: boolean, target_id: string }
export type Avatar = ['file', Blob]
export type Uploaded = { avatar_url: string, request_id: string }
