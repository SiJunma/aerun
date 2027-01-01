export type Empty = Record<string, never>
export type Delete = { method: 'DELETE', body?: never }
export type Schedule = {
  retention_count: number, auto_enabled: boolean, auto_frequency: 'daily' | 'weekly' | 'monthly' | 'every_n_days'
  auto_interval_days: number, auto_time: string, auto_weekday: number, auto_timezone: string
  migration_head?: never
}
export type Restore = { confirm_no_manifest: boolean, confirm_foreign: boolean }
export type ArchivePart = ['file', File, string]
export type Consent = ['overwrite', 'true']
type Reply = { request_id: string }
export type Entry = {
  name: string, created_at: string, size_bytes: number, source: string, migration_head?: number
  manifest: string, foreign: boolean, compatibility: string, restore_allowed: boolean
}
export type Catalog = Reply & {
  settings: Omit<Schedule, 'migration_head'> & {
    migration_head: number, next_run_at?: string, last_run_at?: string, last_run_status?: string
    last_run_error?: string, last_success_at?: string
  }
  summary: {
    count: number, total_bytes: number, free_bytes: number, disk_total_bytes: number
    low_space_warning: boolean, last_backup_bytes?: number
  }
  backups: Entry[]
}
export type List = Catalog & {
  restore_status: { name: string, state: string, reason?: string, updated_at: string, operator_id?: string } | null
}
export type Created = Catalog & { backup: Entry }
export type Run = Catalog & { backup: Entry | null }
export type Removed = Catalog & { deleted: boolean, name: string }
export type Queued = List & { restore_queued: boolean, name: string }
export type Cleared = Reply & { cleared: boolean }
export type Uploaded = Catalog & { backup: Entry | null, retention_pruned: boolean }

type Storage = 'r2' | 's3' | 'b2' | 'wasabi'
type OAuth = 'google_drive' | 'yandex_disk'
type Provider = Storage | OAuth
export type CloudPatch = {
  provider?: Provider, enabled?: boolean, label?: string, endpoint?: string, bucket?: string
  prefix?: string, region?: string, folder_id?: string, folder_path?: string
  access_key_id?: string | undefined, clear_access_key_id?: boolean
  secret_access_key?: string | undefined, clear_secret_access_key?: boolean
  client_id?: string | undefined, client_secret?: string | undefined, clear_client_secret?: boolean
  refresh_token?: string | undefined, clear_refresh_token?: boolean
  id?: never, access_key_id_masked?: never, secret_access_key_masked?: never
}
export type CloudCreate = CloudPatch & (
  { provider: Storage, endpoint: string, bucket: string, access_key_id: string, secret_access_key: string } |
  { provider: OAuth, client_id: string, client_secret: string }
)
export type Exchange = { provider: OAuth, code: string, state: string }
export type EncryptionBody = { passphrase: string, clear?: never } | { clear: true, passphrase?: never }
export type Destination = {
  id: string, provider: Provider, enabled: boolean, label: string, endpoint: string, bucket: string
  prefix: string, region: string, folder_id: string, folder_path: string, console_url: string
  has_access_key_id: boolean, access_key_id_masked: string
  has_secret_access_key: boolean, secret_access_key_masked: string
  client_id: string, has_client_secret: boolean, has_refresh_token: boolean
  last_status: string, last_error: string, last_attempt_at: string, last_success_at: string
  last_backup_name: string, last_size_bytes: number
}
export type Encryption = Reply & { encryption: { encryption_configured: boolean, key_id: string } }
type Destinations = Reply & { destinations: Destination[] }
export type CloudList = Destinations & Encryption
export type Saved = Destinations & { destination: Destination }
export type Dropped = Destinations & { deleted: boolean }
export type Tested = Reply & { ok: boolean, provider: Provider }
export type Sent = Destinations & { ok: boolean }
export type Started = Reply & { authorize_url: string, redirect_uri: string }
export type Connected = Saved & { connected: boolean }
