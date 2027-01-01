import samples from '../../backend/internal/platform/pocketbase/testdata/contracts/mailing.json'
import type { Assert, Checked, Equal } from './economy-assertions'
import type * as C from '../../src/contracts/mailing'
import * as api from '../../src/api/mailing.js'

type S = typeof samples
type Audience = Omit<C.Audience, 'base' | 'activity_mode' | 'recipients'> & { base: string, activity_mode: string }
type Wire = Omit<C.Campaign, 'audience'> & { audience: Audience }
type Preview = Omit<C.Preview, 'items'> & { items: Omit<C.Preview['items'][number], 'hard_exclusions'>[] }
export type MailChecks = [
  Assert<Checked<[C.Preview, C.CampaignReply, C.SettingsReply, C.Queued, C.Rendered]>>,
  Assert<S['draft']['body'] extends C.Letter & { audience: Audience } ? true : false>,
  Assert<S['preview']['body'] extends Omit<C.PreviewBody, 'audience'> & { audience: Audience } ? true : false>,
  Assert<Equal<keyof S['preview']['body'], keyof C.PreviewBody>>,
  Assert<S['draft']['reply']['campaign'] extends Wire ? true : false>,
  Assert<Equal<keyof S['action']['reply']['campaign'], keyof C.Campaign>>,
  Assert<S['preview']['reply'] extends Preview ? true : false>,
  Assert<Equal<C.SettingsBody, S['clear']['body']>>,
  Assert<Equal<C.Letter, S['render']['body']>>,
  Assert<Equal<Parameters<typeof api.createMailCampaign>[0], C.Draft>>,
  Assert<Equal<Parameters<typeof api.previewMailingAudience>[0], C.Audience>>,
  Assert<Equal<ReturnType<typeof api.updateMailCampaign>, Promise<C.CampaignReply>>>,
  Assert<Equal<Awaited<ReturnType<typeof api.updateMailingSettings>>['settings'], S['clear']['reply']['settings']>>,
  Assert<S['render']['reply'] extends Awaited<ReturnType<typeof api.previewMailingEmail>> ? true : false>,
  Assert<S['test']['reply'] extends Awaited<ReturnType<typeof api.sendMailingTest>> ? true : false>
]
