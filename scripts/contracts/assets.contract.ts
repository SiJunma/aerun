import samples from '../../backend/internal/platform/pocketbase/testdata/contracts/assets.json'
import type { Assert, Checked, Equal } from './economy-assertions'
import type * as C from '../../src/contracts/assets'
import * as api from '../../src/api/assets.js'

export type AssetChecks = [
  Assert<Checked<[C.Asset, C.Saved, C.Removed]>>,
  Assert<Equal<C.Saved, typeof samples.upload.reply>>,
  Assert<Equal<C.Saved, typeof samples.replace.reply>>,
  Assert<Equal<C.Removed, typeof samples.remove.reply>>,
  Assert<Equal<keyof typeof samples.upload.form, C.FilePart[0] | C.DisplayName[0]>>,
  Assert<Equal<keyof typeof samples.replace.form, C.FilePart[0]>>,
  Assert<Equal<Parameters<typeof api.uploadAsset>, [File]>>,
  Assert<Equal<Parameters<typeof api.replaceAsset>, [string, File]>>,
  Assert<Equal<ReturnType<typeof api.uploadAsset>, Promise<C.Asset | null>>>,
  Assert<Equal<ReturnType<typeof api.replaceAsset>, Promise<C.Asset | null>>>,
  Assert<Equal<ReturnType<typeof api.deleteAsset>, Promise<void>>>
]
