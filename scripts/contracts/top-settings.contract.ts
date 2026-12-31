import examples from '../../backend/internal/platform/pocketbase/testdata/contracts/settings-tops.json'
import edits from '../../backend/internal/platform/pocketbase/testdata/contracts/settings-top-edits.json'
import { topSettingsPatch, saveTopPageSettings } from '../../src/api/top-settings.js'
import type { TopDelta, TopDraft, TopSettingsRead } from '../../src/contracts/top-settings'
import type { GlobalSettings, SettingsSnapshot } from '../../src/contracts/global-settings'
import type { TopId } from '../../src/contracts/tops'

type Assert<T extends true> = T
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
type Wire = { enableTopPage: boolean, topPageConfig: { order: string[], disabled: string[] } }
type Example = typeof examples[keyof typeof examples] | typeof edits[keyof typeof edits]
declare const read: TopSettingsRead
declare const draft: TopDraft
const patch = topSettingsPatch({ enabled: read.enableTopPage, ...read.topPageConfig }, draft)
const saved = saveTopPageSettings(patch, undefined)
type Config = NonNullable<TopDelta['topPageConfig']>
export type TopSettingsChecks = [
  Assert<Equal<typeof saved, Promise<SettingsSnapshot | null>>>,
  Assert<Equal<Parameters<typeof topSettingsPatch>, [TopDraft, TopDraft]>>,
  Assert<Equal<typeof patch, TopDelta>>,
  Assert<Equal<TopDraft, { enabled: boolean, order: TopId[], disabled: TopId[] }>>,
  Assert<Example['body'] extends { enableTopPage?: boolean, topPageConfig?: Partial<Wire['topPageConfig']> } ? true : false>,
  Assert<Equal<typeof edits.off.body, { enableTopPage: boolean }>>,
  Assert<Equal<keyof typeof edits.reorder.body.topPageConfig, 'order'>>,
  Assert<Equal<keyof typeof examples.disable.body.topPageConfig, 'disabled'>>,
  Assert<Example['settings'] extends Wire ? true : false>,
  Assert<Equal<Config, Partial<TopSettingsRead['topPageConfig']>>>,
  Assert<Equal<TopDelta['enableTopPage'], boolean | undefined>>,
  Assert<GlobalSettings extends TopDelta ? false : true>,
  Assert<TopDraft extends TopDelta ? false : true>,
]
