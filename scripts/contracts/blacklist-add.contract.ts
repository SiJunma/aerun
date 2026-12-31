import samples from '../../backend/internal/platform/pocketbase/testdata/contracts/blacklist-add.json'
import type { Assert, Checked, Equal } from './economy-assertions'
import type { BlockArgs, BlockBody, BlockResult } from '../../src/contracts/blacklist-add'
import { addToBlacklist } from '../../src/api/blacklist.js'

type Sample = typeof samples[keyof typeof samples]
type Wire = Omit<BlockBody, 'user_id' | 'id' | 'created'>
type Example = { target_type: string, target_id: string, reason: string }
export type BlockChecks = [
  Assert<Checked<[BlockArgs, BlockBody, BlockResult]>>,
  Assert<Equal<typeof addToBlacklist, (args: BlockArgs) => Promise<BlockResult>>>,
  Assert<Equal<BlockBody['target_type'], 'user' | 'topic' | 'category'>>,
  Assert<Equal<keyof Wire, keyof Example>>,
  Assert<Wire extends Sample['body'] ? true : false>,
  Assert<Sample['body'] extends Example ? true : false>,
  Assert<Equal<BlockBody['id' | 'created' | 'user_id'], undefined>>,
  Assert<BlockResult['item'] extends typeof samples.add.item & typeof samples.repeat.item ? true : false>,
  Assert<Equal<BlockResult['item']['id' | 'created'] | BlockResult['request_id'], string>>,
]
