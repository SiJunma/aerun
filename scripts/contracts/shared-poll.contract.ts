import { createSharedPoll, sharedPoll } from '../../src/api/shared-poll.js'
import type { Assert, Equal, Checked } from './economy-assertions'
import type { Unsubscribe, Transport } from '../../src/contracts/shared-poll'

const fetchRows = async () => ['row']
const local = createSharedPoll({ fetch: fetchRows })
const named = sharedPoll('rows', { fetch: fetchRows, initialValue: [] })
type Delivery<P extends typeof local> = Parameters<Parameters<P['subscribe']>[0]>
export type PollChecks = [
  Assert<Equal<ReturnType<typeof local.getValue>, string[] | null>>,
  Assert<Equal<ReturnType<typeof named.getValue>, string[] | null>>,
  Assert<Equal<Delivery<typeof local>, [string[] | null, unknown]>>,
  Assert<Equal<Delivery<typeof named>, [string[] | null, unknown]>>,
  Assert<Checked<Delivery<typeof named>>>,
  Assert<Equal<ReturnType<typeof named.subscribe>, Unsubscribe>>,
  Assert<Equal<ReturnType<typeof local.getTransport>, Transport>>,
  Assert<Equal<ReturnType<typeof local.isLoading>, boolean>>,
  Assert<Equal<Parameters<NonNullable<Parameters<typeof createSharedPoll<string[]>>[0]['onError']>>, [unknown]>>
]
