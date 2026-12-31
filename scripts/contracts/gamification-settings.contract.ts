import examples from '../../backend/internal/platform/pocketbase/testdata/contracts/settings-currency.json'
import systems from '../../backend/internal/platform/pocketbase/testdata/contracts/settings-systems.json'
import { economySettingsFormFrom, economySettingsPayload, saveSystemToggle } from '../../src/api/gamification-settings.js'
import type { CurrencyRead, GlobalSettings, SettingsSnapshot } from '../../src/contracts/global-settings'
import type {
  CurrencyBody, CurrencyDelta, CurrencyDraft, SystemDelta, SystemKey, SystemsRead,
} from '../../src/contracts/gamification-settings'

type Assert<T extends true> = T
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
const draft = economySettingsFormFrom(examples.automation.before)
const command = economySettingsPayload({ ...draft, starting_balance: '0', enable_automation: false })
const delta: CurrencyDelta = command
const toggle: SystemDelta = systems.off.body
const saved = saveSystemToggle('enableEconomy', systems.off.body.enableEconomy, undefined)
type Amount = 'starting_balance' | 'max_transfer_amount' | 'daily_transfer_limit'
type Widen<T> = { [K in keyof T]: T[K] extends string ? string : T[K] }
export type GamificationSettingsChecks = [
  Assert<Equal<typeof examples.automation.before, CurrencyRead>>,
  Assert<Equal<typeof examples.automation.settings, CurrencyRead>>,
  Assert<Equal<typeof examples.automation.body, Widen<CurrencyBody>>>,
  Assert<Equal<typeof command, CurrencyBody>>,
  Assert<Equal<typeof draft, CurrencyDraft>>,
  Assert<Equal<CurrencyDraft[Amount], number | string>>,
  Assert<Equal<CurrencyBody[Amount], number>>,
  Assert<Equal<typeof delta.enable_automation, boolean | undefined>>,
  Assert<CurrencyDraft extends CurrencyDelta ? false : true>,
  Assert<CurrencyRead extends CurrencyDelta ? false : true>,
  Assert<Equal<Parameters<typeof saveSystemToggle>, [SystemKey, boolean, string | undefined]>>,
  Assert<Equal<typeof saved, Promise<SettingsSnapshot | null>>>,
  Assert<Equal<typeof toggle.enableEconomy, boolean | undefined>>,
  Assert<Equal<SystemsRead[SystemKey], boolean>>,
  Assert<GlobalSettings extends SystemDelta ? false : true>,
]
