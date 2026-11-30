import { replaceSlot, slotData } from '../game/engine/persist'
import { supabase } from './supabase'

// Your progress (XP, achievements, Daily history, colours, a game in progress) saved with your account, so it
// follows you to another device and a shared computer doesn't have to keep it. Last save wins.
let last = ''
const stamp = (d: Record<string, unknown>) => Number(d['fw-saved-at'] ?? 0)
const sig = (d: Record<string, string>) => JSON.stringify({ ...d, 'fw-saved-at': undefined }) // what changed, not when

/** After signing in: if the account's save is newer than what this device has, use it. */
export async function pullSave() {
  if (!supabase) return
  const { data } = await supabase.rpc('load_progress')
  const local = slotData()
  if (data && typeof data === 'object' && stamp(data) > stamp(local)) replaceSlot(data as Record<string, unknown>)
  last = sig(slotData())
}

/** Saves now if anything changed since the last save. */
export async function pushSave() {
  if (!supabase) return
  const now = slotData()
  const body = sig(now)
  if (body === last) return
  try { localStorage.setItem('fw-saved-at', String(Date.now())) } catch { /* stamp only in the save */ }
  const { error } = await supabase.rpc('save_progress', { p_data: { ...now, 'fw-saved-at': String(Date.now()) } })
  if (!error) last = body
}

/** While signed in: save every 20 seconds if something changed, and when the tab is hidden. Returns stop. */
export function keepSaving() {
  const tick = () => { pushSave().catch(() => {}) }
  const id = window.setInterval(tick, 20_000)
  const hide = () => { if (document.visibilityState === 'hidden') tick() }
  document.addEventListener('visibilitychange', hide)
  return () => { clearInterval(id); document.removeEventListener('visibilitychange', hide) }
}
