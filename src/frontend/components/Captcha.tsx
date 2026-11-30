import { useEffect, useRef } from 'react'

// Cloudflare Turnstile, the "not a robot" check on sign-up, log-in and password reset. Off until a site key is set
// in .env.local (VITE_TURNSTILE_SITE_KEY) and CAPTCHA protection is on in Supabase (see SETUP-ONLINE.md).
export const CAPTCHA_KEY = import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined
type Turnstile = { render: (el: HTMLElement, o: Record<string, unknown>) => string; remove: (id: string) => void }
let script: Promise<Turnstile> | null = null
const load = () => (script ??= new Promise((ok, no) => {
  const s = document.createElement('script')
  s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
  s.async = true
  s.onload = () => ok((window as unknown as { turnstile: Turnstile }).turnstile)
  s.onerror = () => { script = null; no(new Error('The robot check could not load.')) }
  document.head.append(s)
}))

/** The check itself. onToken gets a one-use token when it passes, and null when that expires. */
export default function Captcha({ onToken }: { onToken: (t: string | null) => void }) {
  const box = useRef<HTMLDivElement>(null)
  const cb = useRef(onToken)
  cb.current = onToken
  useEffect(() => {
    if (!CAPTCHA_KEY || !box.current) return
    let id = '', gone = false
    load().then((t) => {
      if (gone || !box.current) return
      id = t.render(box.current, { sitekey: CAPTCHA_KEY, theme: 'dark', callback: (tok: string) => cb.current(tok), 'expired-callback': () => cb.current(null), 'error-callback': () => cb.current(null) })
    }).catch(() => cb.current(null))
    return () => { gone = true; if (id) load().then((t) => t.remove(id)).catch(() => {}) }
  }, [])
  return CAPTCHA_KEY ? <div ref={box} className="captcha" /> : null
}
