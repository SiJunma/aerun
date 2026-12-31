import list from '../../backend/internal/platform/pocketbase/testdata/contracts/economy-awards-list.json'
import creation from '../../backend/internal/platform/pocketbase/testdata/contracts/economy-awards-create.json'
import revision from '../../backend/internal/platform/pocketbase/testdata/contracts/economy-awards-patch.json'
import type { Assert, Checked, Equal } from './economy-assertions'
import { fetchAdminAwardDefs, createAwardDef, updateAwardDef } from '../../src/api/economy.js'
import { awardBody, awardToggle } from '../../src/components/admin/gamification/awardForm.js'
import type { AwardRead, AwardDraft, CreateAwardBody, UpdateAwardArgs, AwardToggleArgs } from '../../src/contracts/economy-awards'

const body = awardBody({ mode: 'leveled', levels: [{ titleEn: 'Next' }] })
const change = awardToggle(revision.patch.saved, false)
const post = createAwardDef(body)
const edit = updateAwardDef(change)
type Row = typeof list.saved.items[number]
type Level = AwardRead['levels'][number]
export type AwardsChecks = [
  Assert<Checked<[AwardRead, AwardDraft, typeof body, typeof change]>>,
  Assert<Equal<Parameters<typeof awardBody>, [AwardDraft]>>,
  Assert<Equal<typeof body, CreateAwardBody>>,
  Assert<Equal<typeof change, AwardToggleArgs>>,
  Assert<typeof change extends UpdateAwardArgs ? true : false>,
  Assert<{ id: string, enabled: boolean, title: { en: string } } extends AwardToggleArgs ? false : true>,
  Assert<Equal<Parameters<typeof createAwardDef>, [CreateAwardBody]>>,
  Assert<Equal<Parameters<typeof updateAwardDef>, [UpdateAwardArgs]>>,
  Assert<Equal<Awaited<typeof post>['award_def'], AwardRead>>,
  Assert<Equal<Awaited<typeof edit>['award_def'], AwardRead>>,
  Assert<Equal<Awaited<ReturnType<typeof fetchAdminAwardDefs>>['items'][number], AwardRead>>,
  Assert<Row | typeof revision.patch.saved extends AwardRead ? true : false>,
  Assert<Equal<keyof Row, keyof AwardRead>>,
  Assert<Equal<Row['levels'][number], Level>>,
  Assert<Equal<keyof typeof creation.create.body, Exclude<keyof CreateAwardBody, 'id' | 'created'>>>,
  Assert<typeof creation.create.body | typeof revision.patch.body extends CreateAwardBody ? true : false>,
  Assert<Equal<typeof creation.create.body, typeof revision.patch.body>>,
  Assert<AwardRead extends UpdateAwardArgs ? false : true>,
  Assert<UpdateAwardArgs extends CreateAwardBody ? false : true>,
]
