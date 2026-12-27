import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './frontend/index.css'
import Root from './frontend/Root.tsx'
import QuickSettings from './frontend/components/QuickSettings.tsx'
import ProgressToasts from './frontend/components/ProgressToasts.tsx'
import Atmosphere from './frontend/components/Atmosphere.tsx'
import CookieBanner from './frontend/components/CookieBanner.tsx'
import Feedback from './frontend/components/Feedback.tsx'
import { applyPrefs, PrefsMotion } from './frontend/prefs.tsx'
import { startTracking } from './backend/track'
import { onlineReady } from './backend/supabase'

startTracking()
applyPrefs()

// Inside another site's page, the online game won't run: a hidden frame could trick players into clicking things
// in their account. (The offline build may be framed: that's how the shared link works.)
const framed = (() => { try { return window.top !== window.self } catch { return true } })()
if (onlineReady && framed) createRoot(document.getElementById('root')!).render(
  <p style={{ padding: 24 }}>The Final Whistle only runs in its own tab. <a href={location.href} target="_blank" rel="noopener noreferrer">Open it here</a>.</p>,
)
else createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <PrefsMotion>
      <Atmosphere />
      {/* first in the page so keyboard users reach the cookie question before anything else */}
      <CookieBanner />
      <Root />
      <QuickSettings />
      <Feedback />
      <ProgressToasts />
    </PrefsMotion>
  </StrictMode>,
)
