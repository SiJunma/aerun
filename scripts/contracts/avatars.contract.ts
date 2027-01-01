import samples from '../../backend/internal/platform/pocketbase/testdata/contracts/avatars.json'
import type { Assert, Checked, Equal } from './economy-assertions'
import type * as C from '../../src/contracts/avatars'
import * as api from '../../src/api/avatars.js'

type S = typeof samples
type Results = {
  uploadMyAvatar: C.Avatar, deleteMyAvatar: C.Avatar
  uploadUserAvatar: C.StaffAvatar, deleteUserAvatar: C.StaffAvatar
  uploadMyHero: C.Hero, deleteMyHero: C.Hero
  uploadUserHero: C.StaffHero, deleteUserHero: C.StaffHero
}
type Replies = { [K in keyof S]: S[K]['reply'] }
type Uploads = Extract<keyof S, `upload${string}`>
export type PictureChecks = [
  Assert<Checked<Results>>,
  Assert<Results extends Replies ? true : false>,
  Assert<Replies extends Results ? true : false>,
  Assert<Equal<keyof S[Uploads]['form'], C.Picture[0]>>,
  Assert<Equal<ReturnType<(typeof api)[keyof S]>, Promise<string>>>,
  Assert<Equal<Parameters<typeof api.uploadMyAvatar>[0], Blob>>,
  Assert<Equal<Parameters<typeof api.uploadUserHero>[1], Blob>>
]
