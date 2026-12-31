import type { SelectedUser } from './topic-selects'

type ServerAmounts = { price?: never, balance?: never }
export type PurchaseArgs = ServerAmounts & {
  buyerId: string, goodId: string, recipientId?: string, anonymous?: boolean, giftMessage?: string
}
export type PurchaseBody = ServerAmounts & {
  good_id: string, recipient_id: string, anonymous: boolean, gift_message: string
}
export type PurchaseOrder = {
  id: string, good_id: string, buyer_id: string, recipient_id: string, anonymous: boolean
  gift_message: string, price: number, status: string, ledger_id: string, created: string
}
export type PurchaseResult = { order: PurchaseOrder, request_id: string }
export type ShopOrder = PurchaseOrder | (Omit<PurchaseOrder, 'buyer_id' | 'anonymous'> & {
  anonymous: true, buyer_id: null
})
type Text = { en?: string, ru?: string }
export type ShopGood = {
  id: string, title: Text, description: Text, image_url: string, price: number
  stock: number, unlimited_stock: boolean, owned?: boolean, sellback_price: number
}
export type Gift = { good: ShopGood, users: SelectedUser[], anonymous: boolean, message: string }
