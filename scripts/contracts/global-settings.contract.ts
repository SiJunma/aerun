import snapshot from '../../backend/internal/platform/pocketbase/testdata/contracts/settings-read.json'
import editor from '../../backend/internal/platform/pocketbase/testdata/contracts/settings-editor.json'
import commands from '../../backend/internal/platform/pocketbase/testdata/contracts/global-settings.json'
import {
  DEFAULT_GLOBAL_SETTINGS, fetchGlobalSettings, getGlobalSettings, updateGlobalSettings, fetchAdminLlmsTxt,
} from '../../src/api/admin.js'
import { createGlobalSettings } from '../../src/api/global-settings.js'
import type {
  GlobalSettings, SettingsDelta, SettingsSnapshot, SettingsListener, EditorResponse, SeoDraft, SeoDelta,
} from '../../src/contracts/global-settings'

type Assert<T extends true> = T
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
type Read = typeof snapshot.guest.settings
type Wire = Omit<GlobalSettings, 'activeDesign' | 'topPageConfig'> & {
  topPageConfig: { order: string[], disabled: string[] }
}
type Patch = Parameters<typeof updateGlobalSettings>[0]
type Result = Promise<SettingsSnapshot | null>

createGlobalSettings(DEFAULT_GLOBAL_SETTINGS)
updateGlobalSettings(commands.allow.body)
updateGlobalSettings(commands.seed.body)
declare const draft: SeoDraft
const seo: SeoDelta = {
  seoNoindex: draft.noindex, metaDescriptionRu: draft.metaRu, metaDescriptionEn: draft.metaEn,
  metaOgImageUrl: draft.ogImage, ...(draft.llmsLoaded ? { llmsTxt: draft.llmsTxt } : {}),
}
updateGlobalSettings(seo)

export type SettingsChecks = [
  Assert<Equal<keyof Read, keyof Wire>>,
  Assert<Read extends Wire ? true : false>,
  Assert<Equal<Omit<Read, 'topPageConfig' | 'gatePages' | 'maintenanceMessage'>,
    Omit<Wire, 'topPageConfig' | 'gatePages' | 'maintenanceMessage'>>>,
  Assert<Equal<typeof editor.empty, EditorResponse>>,
  Assert<Equal<ReturnType<typeof fetchAdminLlmsTxt>, Promise<EditorResponse | null>>>,
  Assert<Equal<ReturnType<typeof fetchGlobalSettings>, Result>>,
  Assert<Equal<ReturnType<typeof updateGlobalSettings>, Result>>,
  Assert<Equal<Parameters<typeof getGlobalSettings>[0], SettingsListener>>,
  Assert<Equal<Patch, SettingsDelta>>,
  Assert<Equal<Patch['seoNoindex'], boolean | undefined>>,
  Assert<Equal<Patch['llmsTxt'], string | undefined>>,
  Assert<Equal<Patch['designForceVersion' | 'designForceEnabled' | 'activeDesign' | 'economyCurrency'], undefined>>,
  Assert<GlobalSettings extends Patch ? false : true>,
  Assert<{ seoNoindex: undefined } extends Patch ? false : true>,
  Assert<typeof commands[keyof typeof commands]['body'] extends Patch ? true : false>,
]
