import { supabase } from './supabase'
import { fail } from './errors'

// Scores are written by the server as each Daily finishes (daily_play in schema.sql); the app can't post one.
export type BoardRow = { pos: number; username: string; points: number; gd: number; rating: number; friend: boolean; me: boolean }

export async function dailyBoard(day: string): Promise<BoardRow[]> {
  if (!supabase) return []
  const { data, error } = await supabase.rpc('daily_board', { p_day: day })
  fail(error)
  return data as BoardRow[]
}
