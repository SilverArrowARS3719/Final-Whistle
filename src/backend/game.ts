import type { RealtimeChannel } from '@supabase/supabase-js'
import { diff, reviveDeep, setIn, type Op, type Store } from '../game/engine/persist'
import { supabase } from './supabase'

export type Seat = { id: string; username: string }
export type Reaction = { emoji: string; from: string; id: number }
export type GameRow = { id: string; code: string; host: string; mode: string; status: 'lobby' | 'playing' | 'finished'; players: Seat[]; state: Record<string, unknown> }

import { fail } from './errors'

export async function createGame(mode: string): Promise<GameRow> {
  const { data, error } = await supabase!.rpc('create_game', { p_mode: mode })
  fail(error)
  return data as GameRow
}
export async function joinByCode(code: string): Promise<GameRow> {
  const { data, error } = await supabase!.rpc('join_game', { p_code: code })
  fail(error)
  if (!(data as GameRow | null)?.id) throw new Error('No game with that code')
  return data as GameRow
}
export async function leaveGame(id: string) {
  fail((await supabase!.rpc('leave_game', { p_game: id })).error)
}
export async function fetchGame(id: string): Promise<GameRow | null> {
  const { data } = await supabase!.from('games').select('*').eq('id', id).maybeSingle()
  return data as GameRow | null
}
export async function inviteToGame(gameId: string, from: string, to: string, mode?: string) {
  const { error } = await supabase!.from('game_invites').insert({ game_id: gameId, from_user: from, to_user: to, mode })
  if (error?.code !== '23505') fail(error) // already invited is fine
}
/** The host's device reports who won. The server checks the game was really played (record_result in schema.sql). */
export async function recordResult(game: GameRow, winnerSeat: number) {
  await supabase!.rpc('record_result', { p_game: game.id, p_winner: game.players[winnerSeat]?.id ?? null })
}

/** Games I'm in that haven't finished, newest first, so I can rejoin them. */
export async function myGames(me: string): Promise<GameRow[]> {
  const { data } = await supabase!.from('games').select('id, code, host, mode, status, players, updated_at')
    .neq('status', 'finished').gt('updated_at', new Date(Date.now() - 2 * 86_400_000).toISOString()) // older games are abandoned
    .contains('players', JSON.stringify([{ id: me }])).order('updated_at', { ascending: false }).limit(10)
  return (data ?? []) as unknown as GameRow[]
}

// Live updates for one row (lobby joins/leaves, start). Returns an unsubscribe.
export function watchGame(id: string, onChange: (g: GameRow | null) => void) {
  const ch = supabase!
    .channel(`row:${id}`, { config: { private: true } }) // private: only players in the game may listen (can_use_channel)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'games', filter: `id=eq.${id}` }, (p) =>
      onChange(p.eventType === 'DELETE' ? null : (p.new as GameRow)))
    .subscribe()
  return () => { supabase!.removeChannel(ch) }
}

// The shared game state. Every change is (1) applied here at once, (2) broadcast to the other players over a
// realtime channel (tens of ms), and (3) saved to the database so a refresh or late reconnect resumes it.
// shortcut: anyone in the game may write any key (the server limits how fast, and only players get in); checking
// turns would mean running each mode's rules on the server, so a player could still cheat in their own game.
// The channel is private: the database decides who may listen and send (can_use_channel in schema.sql).
export class OnlineStore implements Store {
  canInit: boolean
  private state: Record<string, unknown>
  private known: Set<string>
  private subs = new Set<() => void>()
  private reactions = new Set<(r: Reaction) => void>()
  private queue: Op[] = []
  private channel: RealtimeChannel
  private live = false // the live channel is connected
  private poll = 0
  readonly gameId: string

  constructor(game: GameRow, isHost: boolean) {
    this.gameId = game.id
    this.canInit = isHost
    this.state = reviveDeep(game.state ?? {})
    this.known = new Set(Object.keys(this.state))
    this.channel = supabase!
      .channel(`game:${game.id}`, { config: { private: true, broadcast: { self: false, ack: false } } })
      .on('broadcast', { event: 'ops' }, ({ payload }) => this.apply(payload.ops as Op[], true))
      .on('broadcast', { event: 'react' }, ({ payload }) => this.reactions.forEach((f) => f(payload as Reaction)))
      .subscribe((status) => {
        this.live = status === 'SUBSCRIBED'
        // after a reconnect, pull the saved state in case we missed broadcasts
        if (this.live) this.resync()
      })
    // without the live channel, fetch the saved game every few seconds so nobody is left waiting
    this.poll = window.setInterval(() => { if (!this.live) this.resync() }, 4000)
  }

  // a cleared key is stored as null (the server can only set paths), which reads as "never set"
  get(key: string) {
    return this.state[key] ?? undefined
  }

  clear(scope = '') {
    Object.keys(this.state).filter((k) => k.startsWith(scope) && this.state[k] != null).forEach((k) => this.set(k, null))
  }

  /** Emoji reactions go through the server, which signs them with your username so nobody can fake one from you. */
  react(emoji: string) {
    supabase!.rpc('react_game', { p_game: this.gameId, p_emoji: emoji }).then(({ error }) => {
      if (error && import.meta.env.DEV) console.warn('Reaction not sent:', error)
    })
  }
  onReact(fn: (r: Reaction) => void) {
    this.reactions.add(fn)
    return () => { this.reactions.delete(fn) }
  }

  set(key: string, value: unknown) {
    const ops = this.known.has(key) ? diff(this.state[key], value, [key]) : [{ path: [key], value }]
    if (!ops.length) return
    this.known.add(key)
    this.apply(ops, false)
    if (!this.queue.length) queueMicrotask(() => this.flush()) // one message per user action
    this.queue.push(...ops)
  }

  subscribe(fn: () => void) {
    this.subs.add(fn)
    return () => { this.subs.delete(fn) }
  }

  destroy() {
    clearInterval(this.poll)
    supabase!.removeChannel(this.channel)
  }

  private apply(ops: Op[], remote: boolean) {
    for (const op of ops) {
      // changes from other devices are untrusted input: never let a path reach into object internals
      if (!Array.isArray(op.path) || !op.path.length || op.path.some((k) => k === '__proto__' || k === 'constructor' || k === 'prototype')) continue
      if (remote) this.known.add(op.path[0])
      this.state = setIn(this.state, op.path, remote ? reviveDeep(op.value) : op.value) as Record<string, unknown>
    }
    this.subs.forEach((f) => f())
  }

  private flush() {
    const ops = JSON.parse(JSON.stringify(this.queue)) as Op[]
    this.queue = []
    this.channel.send({ type: 'broadcast', event: 'ops', payload: { ops } })
    supabase!.rpc('patch_game', { p_game: this.gameId, p_ops: ops }).then(({ error }) => {
      if (error && import.meta.env.DEV) console.warn('Could not save move:', error)
    })
  }

  private async resync() {
    const g = await fetchGame(this.gameId)
    if (!g || this.queue.length) return
    this.state = reviveDeep(g.state ?? {})
    this.known = new Set(Object.keys(this.state))
    this.subs.forEach((f) => f())
  }
}
