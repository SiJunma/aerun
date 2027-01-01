export type Asset = {
  id: string, name: string, url: string, size_bytes: number, created_at: string, updated_at: string
}
export type FilePart = ['file', File, string]
export type DisplayName = ['name', string]
export type Delete = { method: 'DELETE', body?: never }
export type Removed = { deleted: boolean, request_id: string }
export type Saved = { asset: Asset, request_id: string }
export type Stats = { count: number, totalBytes: number, diskFreeBytes: number, diskTotalBytes: number }
