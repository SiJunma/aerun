import samples from '../../backend/internal/platform/pocketbase/testdata/contracts/backups.json'
import type { Assert, Checked, Equal } from './economy-assertions'
import type * as C from '../../src/contracts/backups'
import * as api from '../../src/api/backups.js'

type S = typeof samples
type Row = Omit<C.Destination, 'provider'> & { provider: string }
type Settings = Omit<C.Schedule, 'migration_head' | 'auto_frequency'> & { auto_frequency: string }
export type BackupChecks = [
  Assert<Checked<[C.Catalog, C.Saved, C.CloudCreate, C.Uploaded, C.Exchange, C.Queued]>>,
  Assert<S['settings']['body'] extends Settings ? true : false>,
  Assert<Equal<keyof S['settings']['body'], keyof Settings>>,
  Assert<Equal<C.Restore, S['restore']['body']>>,
  Assert<Equal<C.ArchivePart[0] | C.Consent[0], keyof S['upload']['form']>>,
  Assert<Equal<Parameters<typeof api.uploadBackup>[0], File>>,
  Assert<Equal<ReturnType<typeof api.uploadBackup>, Promise<C.Uploaded>>>,
  Assert<S['create']['reply']['backup'] extends C.Entry ? true : false>,
  Assert<C.Entry extends S['upload']['reply']['backup'] ? true : false>,
  Assert<S['settings']['reply']['summary'] extends C.Catalog['summary'] ? true : false>,
  Assert<Equal<Parameters<typeof api.updateBackupSettings>[0], C.Schedule>>,
  Assert<Equal<Parameters<typeof api.createCloudDestination>[0], C.CloudCreate>>,
  Assert<S['edit']['body'] extends Parameters<typeof api.updateCloudDestination>[1] ? true : false>,
  Assert<Equal<keyof S['exchange']['body'], keyof C.Exchange>>,
  Assert<Equal<keyof S['cloud']['reply']['destination'], keyof Row>>,
  Assert<S['drive']['reply']['destination'] extends Row ? true : false>,
  Assert<C.Destination extends S['exchange']['reply']['destination'] ? true : false>,
  Assert<S['start']['reply'] extends Awaited<ReturnType<typeof api.startCloudOAuth>> ? true : false>,
  Assert<S['encrypt']['reply'] extends Awaited<ReturnType<typeof api.updateCloudEncryption>> ? true : false>,
  Assert<Equal<ReturnType<typeof api.uploadLatestToCloud>, Promise<C.Sent>>>
]
