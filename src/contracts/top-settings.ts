import type { GlobalSettings, SettingsDelta } from './global-settings'
import type { TopId } from './tops'

export type TopSettingsRead = Pick<GlobalSettings, 'enableTopPage' | 'topPageConfig'>
export type TopDraft = { enabled: boolean, order: TopId[], disabled: TopId[] }
// This form always sends both keys, including an empty disabled list.
export type TopDelta = Required<Pick<SettingsDelta, 'enableTopPage' | 'topPageConfig'>> &
  { [K in Exclude<keyof GlobalSettings, keyof TopSettingsRead>]?: never }
