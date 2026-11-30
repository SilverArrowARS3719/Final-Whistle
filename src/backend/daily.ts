import type { View } from '../game/engine/puzzles'
import { supabase } from './supabase'
import { fail } from './errors'

// The shared Daily lives on the server (schema.sql): it makes the puzzle, keeps the answers, checks each guess
// and writes the score to the day's table. The app only ever sees what a player is allowed to see.
type Today = View | { kind: 'draft' }
const call = async <T,>(fn: string, args: Record<string, unknown>) => { const { data, error } = await supabase!.rpc(fn, args); fail(error); return data as T }
export const dailyToday = (day: string) => call<Today>('daily_today', { p_day: day })
export const dailyPlay = (day: string, move: number[]) => call<View>('daily_play', { p_day: day, p_move: move })
export const dailyVote = (day: string, vote: 'main' | 'daily') => call<void>('daily_vote', { p_day: day, p_vote: vote })
