import list from '../../backend/internal/platform/pocketbase/testdata/contracts/economy-rules-list.json'
import creation from '../../backend/internal/platform/pocketbase/testdata/contracts/economy-rules-create.json'
import revision from '../../backend/internal/platform/pocketbase/testdata/contracts/economy-rules-patch.json'
import type { Assert, Checked, Equal } from './economy-assertions'
import { fetchAdminRules, createRule, updateRule } from '../../src/api/economy.js'
import { ruleDraft, ruleRequest } from '../../src/components/admin/gamification/ruleForm.js'
import type {
  RuleRead, EditableTrigger, NewRuleDraft, EditRuleDraft, CreateRuleBody, UpdateRuleArgs, UpdateRuleBody,
} from '../../src/contracts/economy-rules'

const fresh: NewRuleDraft = { trigger: 'topic_created' }
const draft = ruleDraft({ ...revision.patch.original, trigger: 'post_created', moderated: false })
const insert = ruleRequest(fresh)
const change = ruleRequest({ ...draft, titleEn: 'New' })
const post = createRule(insert)
const edit = updateRule(change)
const body: UpdateRuleBody = revision.patch.body
type Read = typeof list.saved.items[number]
type Wire = Omit<CreateRuleBody, 'trigger' | 'mode' | 'id' | 'created' | 'version'> & { trigger: string, mode: string }
export type RulesChecks = [
  Assert<Checked<[RuleRead, typeof draft, typeof insert, typeof change]>>,
  Assert<Equal<EditableTrigger, 'post_created' | 'topic_created'>>,
  Assert<Equal<typeof draft, EditRuleDraft>>,
  Assert<Equal<typeof insert, CreateRuleBody>>,
  Assert<Equal<typeof change, UpdateRuleArgs>>,
  Assert<Equal<Parameters<typeof createRule>, [CreateRuleBody]>>,
  Assert<Equal<Parameters<typeof updateRule>, [UpdateRuleArgs]>>,
  Assert<Equal<Awaited<typeof post>['rule'], RuleRead>>,
  Assert<Equal<Awaited<typeof edit>['rule'], RuleRead>>,
  Assert<Equal<Awaited<ReturnType<typeof fetchAdminRules>>['items'][number], RuleRead>>,
  Assert<Read | typeof revision.patch.original | typeof revision.patch.saved extends RuleRead ? true : false>,
  Assert<Equal<keyof Read, keyof RuleRead>>,
  Assert<Equal<keyof typeof creation.create.body, keyof Wire>>,
  Assert<Wire extends typeof creation.create.body ? true : false>,
  Assert<typeof creation.create.body extends Wire ? true : false>,
  Assert<Equal<typeof body.version, number>>,
  Assert<Equal<keyof typeof revision.patch.original, keyof RuleRead>>,
  Assert<Equal<keyof typeof revision.patch.saved, keyof RuleRead>>,
  Assert<Equal<typeof revision.patch.body, { version: number, title: { en: string } }>>,
  Assert<UpdateRuleArgs extends UpdateRuleBody ? false : true>,
  Assert<Omit<UpdateRuleArgs, 'version'> extends UpdateRuleArgs ? false : true>,
  Assert<RuleRead extends UpdateRuleArgs ? false : true>,
]
