import type { Assert, Checked, Equal } from './economy-assertions'
import type * as C from '../../src/contracts/rtdb-presence'
import * as api from '../../src/api/rtdb-presence.js'
import samples from '../../backend/internal/platform/pocketbase/testdata/contracts/presence-status.json'
import beats from '../../backend/internal/platform/pocketbase/testdata/contracts/presence-beat.json'
import type { Subscriber } from '../../src/contracts/shared-poll'

export type PresenceChecks = [
  Assert<typeof samples.public.reply extends C.Status ? true : false>,
  Assert<typeof samples.gated.reply extends C.Status ? true : false>,
  Assert<Equal<typeof samples.public.reply.presence.users[number], Pick<C.Member, keyof C.Member>>>,
  Assert<Equal<typeof samples.public.reply.presence.guests[number], C.Guest>>,
  Assert<typeof beats.member.body extends C.MemberBeat ? true : false>,
  Assert<Equal<typeof beats.guest.body, C.GuestBeat>>,
  Assert<Equal<keyof typeof beats.member.body, keyof C.MemberBeat>>,
  Assert<Equal<typeof beats.guest.reply.presence, typeof samples.public.reply.presence>>,
  Assert<typeof beats.member.reply | typeof beats.guest.reply extends C.BeatReply ? true : false>,
  Assert<Equal<Parameters<typeof api.subscribeToOnlineUsers>[0], C.UsersListener>>,
  Assert<Equal<Parameters<typeof api.subscribeToActiveGuestsRtdb>[0], C.GuestsListener>>,
  Assert<Equal<Parameters<typeof api.subscribeToStatus>[0], Subscriber<C.Status>>>,
  Assert<Equal<C.MemberBeat['active_character'], string | null>>,
  Assert<Equal<Parameters<typeof api.updateRtdbActiveCharacter>[1], C.CharacterInput>>,
  Assert<Checked<[C.Status, C.MemberBeat, C.GuestBeat, C.Online, C.Visitor, C.StatusMap]>>
]
