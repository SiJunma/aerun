import buys from '../../backend/internal/platform/pocketbase/testdata/contracts/shop-buy.json'
import orders from '../../backend/internal/platform/pocketbase/testdata/contracts/shop-orders.json'
import list from '../../backend/internal/platform/pocketbase/testdata/contracts/shop-list.json'
import type { Assert, Checked, Equal } from './economy-assertions'
import type { PurchaseArgs, PurchaseBody, PurchaseResult, ShopGood, ShopOrder } from '../../src/contracts/shop-purchase'
import { buyGood, fetchMyOrders, fetchShopGoods } from '../../src/api/economy.js'

type Sample = typeof buys.self | typeof buys.gift
type Wire = Omit<PurchaseBody, 'price' | 'balance'>
type Received = typeof orders.received.items[number]
export type PurchaseChecks = [
  Assert<Checked<[PurchaseArgs, PurchaseBody, PurchaseResult, ShopOrder, ShopGood]>>,
  Assert<Equal<typeof buyGood, (args: PurchaseArgs) => Promise<PurchaseResult>>>,
  Assert<Equal<keyof Wire, keyof Sample['body']>>,
  Assert<Sample['body'] extends Wire ? true : false>,
  Assert<Wire extends typeof buys.self.body ? true : false>,
  Assert<Sample['order'] extends PurchaseResult['order'] ? true : false>,
  Assert<PurchaseResult['order'] extends typeof buys.self.order ? true : false>,
  Assert<Equal<PurchaseBody['price' | 'balance'] | PurchaseArgs['price' | 'balance'], undefined>>,
  Assert<Equal<Awaited<ReturnType<typeof fetchMyOrders>>['items'], ShopOrder[]>>,
  Assert<Equal<Awaited<ReturnType<typeof fetchShopGoods>>['items'], ShopGood[]>>,
  Assert<Equal<keyof Received, keyof ShopOrder>>,
  Assert<Equal<Extract<ShopOrder, { buyer_id: null }>['anonymous'], true>>,
  Assert<Received extends Omit<PurchaseResult['order'], 'buyer_id'> & { buyer_id: null } ? true : false>,
  Assert<Equal<keyof typeof list.player.items[number], keyof ShopGood>>,
  Assert<(typeof list.guest | typeof list.player)['items'][number] extends ShopGood ? true : false>,
]
