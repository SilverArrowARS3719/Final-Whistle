import { createClient, type SupabaseClient } from '@supabase/supabase-js'

// Keys come from .env.local (see SETUP-ONLINE.md). Without them the app runs offline-only.
const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

// read before the client tidies the address bar: a "forgot password" link lands here with type=recovery
export const resetLinkExpired = typeof location !== 'undefined' && /error_code=otp_expired/.test(location.hash)
export const cameToReset = typeof location !== 'undefined' && /type=recovery/.test(location.hash)

// "Keep me logged in" ticked: the session stays in this browser. Not ticked (shared computers): it lives in this tab
// only and is gone when the browser closes.
const REMEMBER = 'fw-remember'
try { // sessions from before the choice existed were kept, so keep treating them that way
  if (localStorage.getItem(REMEMBER) === null && Object.keys(localStorage).some((k) => k.startsWith('sb-') && k.endsWith('-auth-token'))) localStorage.setItem(REMEMBER, '1')
} catch { /* storage blocked */ }
export const remembered = () => { try { return localStorage.getItem(REMEMBER) === '1' } catch { return false } }
export const setRemember = (on: boolean) => { try { localStorage.setItem(REMEMBER, on ? '1' : '0') } catch { /* this visit only */ } }
const authStorage = {
  getItem: (k: string) => { try { return (remembered() ? localStorage : sessionStorage).getItem(k) } catch { return null } },
  setItem: (k: string, v: string) => {
    try { const keep = remembered(); (keep ? localStorage : sessionStorage).setItem(k, v); (keep ? sessionStorage : localStorage).removeItem(k) } catch { /* not kept */ }
  },
  removeItem: (k: string) => { try { localStorage.removeItem(k); sessionStorage.removeItem(k) } catch { /* nothing kept */ } },
}

export const supabase: SupabaseClient | null = url && key
  ? createClient(url, key, { auth: { storage: authStorage }, realtime: { params: { eventsPerSecond: 30 } } })
  : null
export const onlineReady = !!supabase
