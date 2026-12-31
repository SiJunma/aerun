import type { GlobalSettings, SettingsDelta } from './global-settings'
import type { TopId } from './tops'

export type TopSettingsRead = Pick<GlobalSettings, 'enableTopPage' | 'topPageConfig'>
export type TopDraft = { enabled: boolean, order: TopId[], disabled: TopId[] }
export type TopDelta = Pick<SettingsDelta, keyof TopSettingsRead> &
  { [K in Exclude<keyof GlobalSettings, keyof TopSettingsRead>]?: never }
