import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { ArrowClockwise, ChatCircleText, Check, Crown, LockSimple, MagnifyingGlass, ShieldCheck } from '@phosphor-icons/react'
import Seg from '../components/Seg'
import { SkeletonRows } from '../components/Skeleton'
import { markFeedback, messagePlayer, ownerFeedback, ownerPlayers, ownerStatus, ownerVotes, type FeedbackRow, type OwnerStatus, type PlayerRow, type VoteRow } from '../../backend/owner'
import { KINDS, type Kind } from '../../game/engine/puzzles'

const DAY = 86_400_000

const TABS: ('Feedback' | 'Players')[] = ['Feedback', 'Players']
function ago(iso: string | null) {
  if (!iso) return 'never'
  const ms = Date.now() - new Date(iso).getTime()
  if (ms < 60_000) return 'just now'
  if (ms < 3_600_000) return `${Math.floor(ms / 60_000)} min ago`
  if (ms < DAY) return `${Math.floor(ms / 3_600_000)} h ago`
  if (ms < 30 * DAY) return `${Math.floor(ms / DAY)} d ago`
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
}

/** Owner tools: every account, every piece of feedback, and messages to any player. Owners only (the database checks). */
export default function Owner({ onProfile }: { onProfile: () => void }) {
  const [status, setStatus] = useState<OwnerStatus | null>(null)
  const [tab, setTab] = useState<'Feedback' | 'Players'>('Feedback')
  const [players, setPlayers] = useState<PlayerRow[] | null>(null)
  const [feedback, setFeedback] = useState<FeedbackRow[] | null>(null)
  const [votes, setVotes] = useState<VoteRow[]>([])
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    setError('')
    try {
      const [p, f, v] = await Promise.all([ownerPlayers(), ownerFeedback(), ownerVotes()])
      setPlayers(p); setFeedback(f); setVotes(v)
    } catch (e) { setError((e as Error).message) }
  }, [])
  useEffect(() => { ownerStatus().then((s) => { setStatus(s); if (s === 'owner') load() }) }, [load])

  if (status === null) return <div className="owner"><SkeletonRows rows={5} /></div>
  if (status !== 'owner')
    return (
      <div className="owner need-account panel pad stack">
        <h2><LockSimple weight="bold" /> Owner tools</h2>
        {status === 'needs-two-step' ? (
          <>
            <p className="dim">This account is an owner, but owner tools only open after the 6-digit code. Turn on two-step login on your profile, then log out and back in.</p>
            <div><button className="btn primary" onClick={onProfile}><ShieldCheck weight="bold" /> Turn on two-step login</button></div>
          </>
        ) : <p className="dim">These are only for the people who run the game.</p>}
      </div>
    )

  const waiting = feedback?.filter((f) => f.status === 'new').length ?? 0
  const week = players?.filter((p) => Date.now() - new Date(p.joined).getTime() < 7 * DAY).length ?? 0
  const active = players?.filter((p) => p.last_seen && Date.now() - new Date(p.last_seen).getTime() < 7 * DAY).length ?? 0

  return (
    <div className="owner stack">
      <div className="screen-head">
        <div className="stack" style={{ gap: 8 }}>
          <span className="label"><Crown weight="fill" /> Owner tools</span>
          <h2>Everyone, in one place</h2>
        </div>
        <button className="btn ghost sm" onClick={load}><ArrowClockwise weight="bold" /> Refresh</button>
      </div>
      <dl className="own-strip">
        <div><dt>Accounts</dt><dd className="num">{players?.length ?? '–'}</dd></div>
        <div><dt>New this week</dt><dd className="num">{players ? week : '–'}</dd></div>
        <div><dt>In this week</dt><dd className="num">{players ? active : '–'}</dd></div>
        <div className={waiting ? 'hot' : ''}><dt>Feedback waiting</dt><dd className="num">{feedback ? waiting : '–'}</dd></div>
      </dl>
      {error && <p className="small" role="alert" style={{ color: 'var(--hot)' }}>{error}</p>}
      <Seg id="owner-tab" options={TABS} value={tab} onChange={setTab}
        label={(t) => (t === 'Feedback' && waiting ? `Feedback (${waiting})` : t)} />
      {tab === 'Feedback'
        ? <><Votes rows={votes} /><FeedbackList rows={feedback} onChange={load} /></>
        : <PlayerList rows={players} />}
    </div>
  )
}

/** From the end of each Daily: should that game be a main game? Each player's latest vote per game. */
function Votes({ rows }: { rows: VoteRow[] }) {
  if (!rows.length) return null
  return (
    <div className="panel pad stack own-votes">
      <span className="label">Daily votes: should it be a main game?</span>
      <ul className="own-list">
        {rows.map((g) => (
          <li key={g.kind} className="own-vote">
            <b>{KINDS[g.kind as Kind]?.name ?? g.kind}</b>
            <span className="own-vote-bar" aria-hidden><i style={{ flexGrow: Number(g.main) }} /><i style={{ flexGrow: Number(g.daily) }} /></span>
            <span className="small"><b className="num">{g.main}</b> main game · <b className="num">{g.daily}</b> keep daily</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function FeedbackList({ rows, onChange }: { rows: FeedbackRow[] | null; onChange: () => void }) {
  const [replying, setReplying] = useState<number | null>(null)
  const [busy, setBusy] = useState<number | null>(null)
  if (!rows) return <SkeletonRows rows={4} />
  if (!rows.length) return <p className="dim">No feedback yet. It shows up here as soon as someone sends some.</p>
  const toggle = async (f: FeedbackRow) => {
    setBusy(f.id)
    try { await markFeedback(f.id, f.status === 'new' ? 'fixed' : 'new'); onChange() } finally { setBusy(null) }
  }
  return (
    <ul className="own-list">
      {rows.map((f) => (
        <li key={f.id} className={`own-card ${f.status}`}>
          <div className="own-card-head">
            <b>{f.username ? `@${f.username}` : f.name}</b>
            {f.username && f.name !== f.username && <span className="dim small">({f.name})</span>}
            {!f.user_id && <span className="own-tag">Guest</span>}
            <span className={`own-tag ${f.status === 'new' ? 'new' : 'ok'}`}>{f.status === 'new' ? 'New' : 'Fixed'}</span>
            <span className="dim small own-when">{ago(f.at)}{f.screen ? ` · on ${f.screen}` : ''}{f.version ? ` · v${f.version}` : ''}</span>
          </div>
          <p className="own-msg">{f.message}</p>
          {f.reply && <p className="own-reply"><span className="small dim">You replied {ago(f.replied_at)}</span>{f.reply}</p>}
          <div className="row own-actions">
            <button className="btn ghost sm" onClick={() => toggle(f)} disabled={busy === f.id}>
              {f.status === 'new' ? <><Check weight="bold" /> Mark fixed</> : 'Reopen'}
            </button>
            {f.user_id
              ? <button className="btn sm" onClick={() => setReplying(replying === f.id ? null : f.id)}><ChatCircleText weight="bold" /> Reply</button>
              : <span className="small dim">Guests can't get replies.</span>}
          </div>
          {replying === f.id && f.user_id && (
            <Composer to={f.username ? `@${f.username}` : f.name} send={(body) => messagePlayer(f.user_id!, body, f.id)} onDone={() => { setReplying(null); onChange() }} />
          )}
        </li>
      ))}
    </ul>
  )
}

function PlayerList({ rows }: { rows: PlayerRow[] | null }) {
  const [q, setQ] = useState('')
  const [writing, setWriting] = useState<string | null>(null)
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase()
    return (rows ?? []).filter((p) => !s || (p.username ?? '').toLowerCase().includes(s) || (p.email ?? '').toLowerCase().includes(s))
  }, [rows, q])
  if (!rows) return <SkeletonRows rows={5} />
  return (
    <div className="stack" style={{ gap: 14 }}>
      <label className="own-search">
        <MagnifyingGlass weight="bold" aria-hidden />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by username or email" aria-label="Search players" />
      </label>
      <ul className="own-list">
        {shown.map((p) => (
          <li key={p.id} className="own-card own-player">
            <div className="own-card-head">
              <b>{p.username ? `@${p.username}` : <span className="dim">No username yet</span>}</b>
              {p.owner && <span className="own-tag ok"><Crown weight="fill" /> Owner</span>}
              {p.two_step && <span className="own-tag"><ShieldCheck weight="fill" /> Two-step</span>}
            </div>
            <dl className="own-facts">
              <div><dt>Email</dt><dd>{p.email ?? '–'}</dd></div>
              <div><dt>Joined</dt><dd>{ago(p.joined)}</dd></div>
              <div><dt>Last in</dt><dd>{ago(p.last_seen)}</dd></div>
              <div><dt>Online games</dt><dd className="num">{p.games} played · {p.wins} won</dd></div>
              <div><dt>Feedback</dt><dd className="num">{p.feedback}</dd></div>
            </dl>
            <div className="row own-actions">
              <button className="btn sm" onClick={() => setWriting(writing === p.id ? null : p.id)}><ChatCircleText weight="bold" /> Message</button>
            </div>
            {writing === p.id && <Composer to={p.username ? `@${p.username}` : (p.email ?? 'this player')} send={(body) => messagePlayer(p.id, body)} onDone={() => setWriting(null)} />}
          </li>
        ))}
        {!shown.length && <li className="dim">Nobody matches "{q}".</li>}
      </ul>
    </div>
  )
}

/** Write a message that pops up in one player's game. */
function Composer({ to, send, onDone }: { to: string; send: (body: string) => Promise<void>; onDone: () => void }) {
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [sent, setSent] = useState(false)
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!body.trim()) return setError('Write a message first.')
    setBusy(true); setError('')
    try { await send(body.trim()); setSent(true); setTimeout(onDone, 1200) } catch (err) { setError((err as Error).message) } finally { setBusy(false) }
  }
  if (sent) return <p className="small accent own-sent" role="status"><Check weight="bold" /> Sent. It pops up in {to}'s game.</p>
  return (
    <form className="own-compose" onSubmit={submit} noValidate>
      <label className="small dim" htmlFor="own-compose-text">Message to {to}. It pops up in their game.</label>
      <textarea id="own-compose-text" className="fb-text" value={body} onChange={(e) => { setBody(e.target.value.slice(0, 1000)); setError('') }} rows={3} autoFocus placeholder="e.g. Fixed it, thanks for telling us!" />
      {error && <p className="small" role="alert" style={{ color: 'var(--hot)' }}>{error}</p>}
      <div className="row" style={{ gap: 8, justifyContent: 'flex-end' }}>
        <button type="button" className="btn ghost sm" onClick={onDone} disabled={busy}>Cancel</button>
        <button type="submit" className="btn primary sm" disabled={busy}>{busy ? 'Sending…' : 'Send'}</button>
      </div>
    </form>
  )
}
