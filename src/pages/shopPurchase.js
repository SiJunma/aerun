// @ts-check
import { buyGood } from '../api/economy.js';

/** @import { Gift, ShopGood } from '../contracts/shop-purchase' */
/** @typedef {{ uid: string }} Buyer */

/** @param {Buyer} user @param {ShopGood} good */
export const buyForSelf = (user, good) => buyGood({ buyerId: user.uid, goodId: good.id });

/** @param {Buyer} user @param {Gift} gift @param {Gift['users'][number]} recipient */
export const buyGift = (user, gift, recipient) => buyGood({
  buyerId: user.uid,
  goodId: gift.good.id,
  recipientId: recipient.id,
  anonymous: Boolean(gift.anonymous),
  giftMessage: gift.message.trim(),
});
