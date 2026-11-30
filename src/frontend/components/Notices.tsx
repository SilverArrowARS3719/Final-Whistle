import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { ChatCircleText } from '@phosphor-icons/react'
import { markRead, unreadNotices, watchNotices, type Notice } from '../../backend/notices'
import { openFeedback } from './Feedback'
import Kicko from './Kicko'

const ease = [0.16, 1, 0.3, 1] as const

/** Messages from the team: unread ones pop up when the game opens, new ones the moment they're sent. */
export default function Notices({ me }: { me: string }) {
  const [queue, setQueue] = useState<Notice[]>([])

  useEffect(() => {
    let live = true
    unreadNotices().then((n) => { if (live) setQueue(n) })
    const off = watchNotices(me, (n) => setQueue((q) => (q.some((x) => x.id === n.id) ? q : [...q, n])))
    return () => { live = false; off() }
  }, [me])

  const n = queue[0]
  const done = () => { markRead(n.id); setQueue((q) => q.slice(1)) }

  return (
    <AnimatePresence>
      {n && (
        <motion.div key={n.id} className="del-scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <motion.div className="del notice" role="dialog" aria-modal="true" aria-labelledby="notice-from"
            initial={{ opacity: 0, y: 24, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 12 }} transition={{ duration: 0.3, ease }}>
            <header className="notice-head">
              <Kicko pose="whistle" size={72} />
              <span>
                <span className="small dim">{n.feedback_id ? 'A reply to your feedback' : 'A message for you'}</span>
                <h3 id="notice-from">From The Final Whistle team</h3>
              </span>
            </header>
            <p className="notice-body">{n.body}</p>
            <span className="small dim">{new Date(n.at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}{queue.length > 1 ? ` · 1 of ${queue.length}` : ''}</span>
            <div className="row del-foot">
              <button className="btn ghost" onClick={() => { done(); openFeedback('menu') }}><ChatCircleText weight="bold" /> Reply</button>
              <button className="btn primary" onClick={done} autoFocus>Got it</button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
