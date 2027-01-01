import samples from '../../backend/internal/platform/pocketbase/testdata/contracts/character.json'
import type { Assert, Checked, Equal } from './economy-assertions'
import type * as C from '../../src/contracts/character'
import * as api from '../../src/api/character.js'

export type MaskChecks = [
  Assert<Checked<[C.Mask, C.Removed, C.Uploaded, C.Draft]>>,
  Assert<Equal<C.MaskBody, typeof samples.create.body>>,
  Assert<Equal<C.MaskBody, typeof samples.clear.body>>,
  Assert<typeof samples.create.reply extends C.Mask ? true : false>,
  Assert<C.Mask extends typeof samples.clear.reply ? true : false>,
  Assert<Equal<C.Removed, typeof samples.remove.reply>>,
  Assert<Equal<C.Uploaded, typeof samples.upload.reply>>,
  Assert<Equal<C.Avatar, [keyof typeof samples.upload.form, Blob]>>,
  Assert<Equal<Parameters<typeof api.uploadCharacterAvatar>[1], Blob>>,
  Assert<Equal<ReturnType<typeof api.uploadCharacterAvatar>, Promise<string>>>,
  Assert<Equal<ReturnType<typeof api.addCharacter>, Promise<string>>>,
  Assert<Equal<Parameters<typeof api.updateCharacter>[2], C.Draft>>,
  Assert<Equal<ReturnType<typeof api.deleteCharacter>, Promise<void>>>
]
