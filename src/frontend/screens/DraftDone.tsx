import { usePersist } from '../../game/engine/persist'
import { HostOnly, useOnline } from '../online'
import { motion } from 'motion/react'
import { ArrowRight, Check } from '@phosphor-icons/react'
import Pitch from '../components/Pitch'
import type { Team } from '../../game/engine/draft'

export default function DraftDone({ teams, onAllDone, next = 'To the tournament', cpu = [] }: { teams: Team[]; onAllDone: () => void; next?: string; cpu?: boolean[] }) {
  // the computer is always happy with its squad
  const [done, setDone] = usePersist('done:flags', () => teams.map((_, i) => !!cpu[i]))
  const o = useOnline()
  return (
    <div>
      <div className="screen-head">
        <h2>Squads are in.</h2>
        <div className="stack" style={{ gap: 6, justifyItems: 'end' }}>
          <HostOnly note="The host moves on once everyone is done">
            <button className="btn primary lg" disabled={!done.every(Boolean)} onClick={onAllDone}>
              {next} <ArrowRight weight="bold" />
            </button>
          </HostOnly>
          {!done.every(Boolean) && <span className="small dim">Each player looks over their squad and presses <b>Done choosing</b> first.</span>}
        </div>
      </div>
      <div className="formations">
        {teams.map((t, i) => (
          <motion.div
            key={i}
            className="panel pad stack"
            initial={{ opacity: 0, y: 40, rotateX: 18 }}
            animate={{ opacity: 1, y: 0, rotateX: 0 }}
            transition={{ delay: i * 0.1, duration: 0.7, ease: [0.16, 1, 0.3, 1] }}
          >
            <div className="row" style={{ justifyContent: 'space-between', gap: 10 }}>
              <h3 className="clip-name">{t.name}</h3>
              <button className={`btn sm ${done[i] ? 'ghost' : 'primary'}`} disabled={done[i] || (o.online && o.mySeat !== i)} onClick={() => setDone(done.map((d, j) => d || j === i))}>
                {done[i] ? <><Check weight="bold" /> {cpu[i] ? 'Computer ready' : 'Done'}</> : 'Done choosing'}
              </button>
            </div>
            <Pitch team={t} compact />
            <p className="small dim">Bench (filled for you from players nobody drafted): {t.bench.map((b) => `${b.name} (${b.ovr})`).join(', ')}</p>
          </motion.div>
        ))}
      </div>
    </div>
  )
}
