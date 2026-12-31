import list from '../../backend/internal/platform/pocketbase/testdata/contracts/economy-goods-list.json'
import creation from '../../backend/internal/platform/pocketbase/testdata/contracts/economy-goods-create.json'
import revision from '../../backend/internal/platform/pocketbase/testdata/contracts/economy-goods-patch.json'
import type { Assert, Checked, Equal } from './economy-assertions'
import { fetchAdminGoods, createAdminGood, updateAdminGood } from '../../src/api/economy.js'
import { goodBody } from '../../src/components/admin/gamification/goodForm.js'
import type { GoodDraft, GoodKind, GoodRead, CreateGoodBody, UpdateGoodArgs } from '../../src/contracts/economy-goods'

type Saved = typeof list.saved.items[number]
type Wire = Omit<CreateGoodBody, 'item_def_id' | 'award_def_id' | 'kind' | 'title' | 'description' | 'style_value' | 'token_key' | 'id'> & {
  kind: string, title: { en: string }, description: {}
}
const body = goodBody({ kind: 'profile_field', price: '10' })
const post = createAdminGood(body)
const edit = updateAdminGood({ ...body, id: 'good' })
export type GoodsChecks = [
  Assert<Checked<[GoodDraft, typeof body, GoodRead, UpdateGoodArgs]>>,
  Assert<Equal<Parameters<typeof goodBody>, [GoodDraft]>>,
  Assert<Equal<typeof body, CreateGoodBody>>,
  Assert<Equal<Parameters<typeof createAdminGood>, [CreateGoodBody]>>,
  Assert<Equal<Parameters<typeof updateAdminGood>, [UpdateGoodArgs]>>,
  Assert<Equal<Awaited<typeof post>['good'], GoodRead>>,
  Assert<Equal<Awaited<typeof edit>['good'], GoodRead>>,
  Assert<Equal<Awaited<ReturnType<typeof fetchAdminGoods>>['items'][number], GoodRead>>,
  Assert<Saved extends GoodRead ? true : false>,
  Assert<Equal<keyof Saved, Exclude<keyof GoodRead, 'definition_unavailable'> | 'description' | 'stock' | 'unlimited_stock' | 'per_user_limit'
    | 'profile_field_key' | 'profile_field_value' | 'sellback_price' | 'style_value' | 'token_key'>>,
  Assert<typeof revision.patch.saved extends GoodRead ? true : false>,
  Assert<GoodRead extends CreateGoodBody ? false : true>,
  Assert<Equal<keyof typeof creation.create.body, keyof Wire>>,
  Assert<{ [K in keyof Wire]: NonNullable<Wire[K]> } extends typeof creation.create.body ? true : false>,
  Assert<typeof revision.patch.body extends Wire ? true : false>,
  Assert<Equal<Extract<CreateGoodBody, { kind: 'item' }>['item_def_id'], string>>,
  Assert<Equal<Extract<CreateGoodBody, { kind: 'award' }>['award_def_id'], string>>,
  Assert<{ id: string, item_def_id: string } extends UpdateGoodArgs ? true : false>,
  Assert<{ id: string, item_def_id: string, award_def_id: string } extends UpdateGoodArgs ? false : true>,
  Assert<Equal<GoodKind, 'profile_field' | 'item' | 'award' | 'nickname_color' | 'mask_slot' | 'nickname_token' | 'status_style'>>,
]
