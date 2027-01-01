import type { Assert, Checked, Equal } from './economy-assertions'
import type * as C from '../../src/contracts/realtime-signals'
import * as api from '../../src/api/realtime-signals.js'
import frames from '../../backend/internal/platform/pocketbase/testdata/contracts/realtime-collection.json'
import topic from '../../backend/internal/platform/pocketbase/testdata/contracts/realtime-topic.json'

type RecordSample = typeof frames.private.reply.record
type SameKeys<A, B> = Equal<keyof A, keyof B>
type DM = Extract<C.SignalRecord, { topic: 'dm.post' | 'dm.read' }>
export type SignalChecks = [
  Assert<Equal<typeof frames.keepalive.reply, { record: { topic: string } }>>,
  Assert<SameKeys<typeof frames.keepalive.reply.record, C.KeepaliveFrame['record']>>,
  Assert<SameKeys<RecordSample, C.SignalRecord>>,
  Assert<Equal<RecordSample, Record<keyof C.SignalRecord, string>>>,
  Assert<Equal<typeof frames.private.reply, { action: string, record: RecordSample }>>,
  Assert<Equal<typeof topic.reader.reply, Record<keyof C.TopicFrame, string>>>,
  Assert<Equal<Extract<C.CollectionFrame, C.TopicFrame>, never>>,
  Assert<Equal<Extract<C.SignalRecord['topic'], C.KeepaliveFrame['record']['topic']>, never>>,
  Assert<Equal<Extract<C.MessageId, Parameters<C.OnSignal>[1]>, never>>,
  Assert<Equal<DM['entity_id'], C.ConversationId>>,
  Assert<Equal<Parameters<typeof api.subscribeToRealtimeSignals>[0], C.OnSignal | null>>,
  Assert<Equal<Parameters<typeof api.subscribeToTopicSignals>[1], C.OnTopic>>,
  Assert<Checked<[C.CollectionFrame, C.TopicFrame, Parameters<C.OnSignal>]>>
]
