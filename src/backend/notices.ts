import { supabase } from './supabase'

// Messages the owners send to one player. The database only ever shows a player their own.
export type Notice = { id: number; body: string; feedback_id: number | null; at: string }

export async function unreadNotices(): Promise<Notice[]> {
  if (!supabase) return []
  const { data } = await supabase.from('notices').select('id, body, feedback_id, at').is('read_at', null).order('at')
  return (data ?? []) as Notice[]
}
export async function markRead(id: number) {
  await supabase?.rpc('notice_read', { p_id: id })
}
/** New messages arrive live while the game is open. Returns an unsubscribe. */
export function watchNotices(me: string, onNew: (n: Notice) => void) {
  if (!supabase) return () => {}
  const ch = supabase.channel(`notices:${me}`, { config: { private: true } })
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notices', filter: `to_user=eq.${me}` }, (p) => onNew(p.new as Notice))
    .subscribe()
  return () => { supabase!.removeChannel(ch) }
}
