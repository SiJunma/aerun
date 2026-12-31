import examples from '../../backend/internal/platform/pocketbase/testdata/contracts/settings-tops.json'
import { saveTopPageSettings } from '../../src/api/top-settings.js'
import type { TopDelta, TopDraft, TopSettingsRead } from '../../src/contracts/top-settings'
import type { GlobalSettings, SettingsSnapshot } from '../../src/contracts/global-settings'
import type { TopId } from '../../src/contracts/tops'

type Assert<T extends true> = T
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
type Wire = { enableTopPage: boolean, topPageConfig: { order: string[], disabled: string[] } }
type Example = typeof examples[keyof typeof examples]
declare const read: TopSettingsRead
const saved = saveTopPageSettings({ enabled: read.enableTopPage, ...read.topPageConfig }, undefined)
export type TopSettingsChecks = [
  Assert<Equal<typeof saved, Promise<SettingsSnapshot | null>>>,
  Assert<Equal<Parameters<typeof saveTopPageSettings>[0], TopDraft>>,
  Assert<Equal<TopDraft, { enabled: boolean, order: TopId[], disabled: TopId[] }>>,
  Assert<Equal<keyof Example['body'], keyof TopSettingsRead>>,
  Assert<Example['body'] extends Wire ? true : false>,
  Assert<Example['settings'] extends Wire ? true : false>,
  Assert<Equal<Pick<TopDelta, keyof TopSettingsRead>, TopSettingsRead>>,
  Assert<Equal<TopDelta['topPageConfig']['order'][number], TopId>>,
  Assert<Equal<TopDelta['topPageConfig']['disabled'][number], TopId>>,
  Assert<GlobalSettings extends TopDelta ? false : true>,
  Assert<TopDraft extends TopDelta ? false : true>,
]
