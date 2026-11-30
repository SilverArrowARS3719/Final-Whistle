import { supabase } from './supabase'
import { fail } from './errors'

// Owner tools. The database checks every call (owner flag + two-step login), so these only ever return data
// to an owner; for anyone else they fail.
export type OwnerStatus = 'owner' | 'needs-two-step' | 'player'
export type PlayerRow = { id: string; username: string | null; email: string | null; joined: string; last_seen: string | null; two_step: boolean; owner: boolean; games: number; wins: number; feedback: number }
export type FeedbackRow = { id: number; at: string; name: string; message: string; screen: string | null; version: string | null; user_id: string | null; username: string | null; status: 'new' | 'fixed'; reply: string | null; replied_at: string | null }

const call = async <T,>(fn: string, args?: Record<string, unknown>): Promise<T> => {
  const { data, error } = await supabase!.rpc(fn, args)
  if (error?.code === 'P0001' && error.message === 'not allowed') throw new Error('Owner tools need an owner account signed in with two-step login.')
  fail(error)
  return data as T
}

/** Whether to show the Owner tools menu item. Anything unexpected counts as a player. */
export async function ownerStatus(): Promise<OwnerStatus> {
  if (!supabase) return 'player'
  try { return await call<OwnerStatus>('owner_status') } catch { return 'player' }
}
export const ownerPlayers = () => call<PlayerRow[]>('owner_players')
export type VoteRow = { kind: string; main: number; daily: number }
export const ownerVotes = () => call<VoteRow[]>('owner_votes')
export const ownerFeedback = () => call<FeedbackRow[]>('owner_feedback', { p_days: 365 })
export const markFeedback = (id: number, status: 'new' | 'fixed') => call<void>('owner_mark_feedback', { p_id: id, p_status: status })
/** A message that pops up in that player's game. Pass the feedback id when it's a reply. */
export const messagePlayer = (user: string, body: string, feedback?: number) => call<void>('owner_message', { p_user: user, p_body: body, p_feedback: feedback ?? null })
