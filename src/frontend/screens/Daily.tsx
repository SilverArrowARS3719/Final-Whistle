import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { ArrowLeft, ArrowRight, CalendarCheck, Check, Copy, Fire, GridNine, Link, Play, ShareNetwork, SquaresFour, ThumbsUp, Trophy, UserFocus } from '@phosphor-icons/react'
import { PLAYERS, surname, type Player } from '../../game/data/players'
import { FORMATIONS } from '../../game/data/formations'
import Pitch from '../components/Pitch'
import { Confetti } from '../components/Atmosphere'
import PlayerCard from '../components/PlayerCard'
import {
  addDays, bestRating, dailyFor, dailyNumber, dailyTeam, dayKey, loadDaily, OPP_LABELS, playDaily, playDailyMatch, saveDay, shareText, streakOf,
  type DailyResult as DraftResult, type DayRecord, type Outcome,
} from '../../game/engine/daily'
import { KINDS, kindFor, localView, shareView, type Kind, type Puzzle, type View } from '../../game/engine/puzzles'
import { dailyPlay, dailyToday, dailyVote } from '../../backend/daily'
import { onlineReady } from '../../backend/supabase'
import { GridGame, Groups, Legend } from './Puzzles'
import { effectiveOvr } from '../../game/engine/position'
import { record } from '../../game/engine/progress'
import { sfx } from '../../game/engine/sfx'
import type { Account } from '../../backend/auth'
import { dailyBoard, type BoardRow } from '../../backend/dailyBoard'
import { track } from '../../backend/track'
import Match from './Match'
import { SkeletonRows } from '../components/Skeleton'

const OUTCOME: Record<Outcome, { label: string; cls: string }> = {
  W: { label: 'Won', cls: 'w' }, WP: { label: 'Won on pens', cls: 'wp' }, LP: { label: 'Lost on pens', cls: 'lp' }, L: { label: 'Lost', cls: 'l' },
}
const ease = [0.16, 1, 0.3, 1] as const

function useUntilMidnight() {
  const calc = () => { const n = new Date(); const m = new Date(n); m.setHours(24, 0, 0, 0); return m.getTime() - n.getTime() }
  const [ms, setMs] = useState(calc)
  useEffect(() => { const id = setInterval(() => setMs(calc()), 30_000); return () => clearInterval(id) }, [])
  const h = Math.floor(ms / 3_600_000), m = Math.floor((ms % 3_600_000) / 60_000)
  return `${h}h ${String(m).padStart(2, '0')}m`
}

type History = ReturnType<typeof loadDaily>
type GameProps = { view: View; onMove: (m: number[]) => Promise<View | null> }
const ICON: Record<Puzzle, ReactNode> = { legend: <UserFocus weight="fill" />, grid: <GridNine weight="fill" />, groups: <SquaresFour weight="fill" /> }
const GAME = { legend: Legend, grid: GridGame, groups: Groups } as unknown as Record<Puzzle, (p: GameProps) => ReactNode>
const HOW: Record<Puzzle, string> = {
  legend: 'One mystery legend. Name any player and each guess shows how close you are: nation, position, era, rating, club and league. Eight tries.',
  grid: 'Nine squares. Each needs a player who played for the club on its row and fits its column. Nine guesses, each player once.',
  groups: 'Sixteen players, four hidden groups of four. Pick four that belong together. Four mistakes and it is over.',
}

/** The Daily: one game a day, the same for everyone, one go. The game changes day to day (puzzles.ts). */
export default function Daily({ account }: { account: Account | null }) {
  const key = dayKey()
  const [history, setHistory] = useState(loadDaily)
  const rec = history[key]
  // dev only: ?daily=grid tries a game offline on any day
  const forced = import.meta.env.DEV ? new URLSearchParams(location.search).get('daily') : null
  const kind: Kind = rec ? rec.kind ?? 'draft' : forced && forced in KINDS ? (forced as Kind) : kindFor(key)
  const save = (next: DayRecord) => setHistory(saveDay(key, next))
  const finish = (next: DayRecord) => {
    const all = saveDay(key, next)
    setHistory(all)
    const s = streakOf(all, key)
    const points = next.result!.points
    record({ kind: 'daily', points, streak: s })
    track('daily_done', { number: dailyNumber(key), kind, points, streak: s })
  }

  if (kind === 'draft')
    return rec?.result ? <DailyResult account={account} history={history} onVote={save} /> : <DraftDay history={history} save={save} finish={finish} />
  // signed in, the server runs the puzzle; without an account it's worked out here (not the shared one, no table)
  const online = onlineReady && !!account && !forced
  return <PuzzleDay key={online ? 'server' : 'local'} kind={kind} online={online} account={account} history={history} save={save} finish={finish} />
}

function PuzzleDay({ kind, online, account, history, save, finish }: {
  kind: Puzzle; online: boolean; account: Account | null; history: History; save: (r: DayRecord) => void; finish: (r: DayRecord) => void
}) {
  const key = dayKey()
  const rec = history[key]
  const [view, setView] = useState<View | null>(() => (online ? null : localView(kind, key, rec?.moves ?? [])))
  const [error, setError] = useState('')
  const [tries, setTries] = useState(0) // "Try again" reloads
  const [started, setStarted] = useState(!!rec?.moves?.length)
  useEffect(() => {
    if (!online) return
    let live = true
    dailyToday(key).then((v) => {
      if (!live || v.kind === 'draft') return
      setView(v)
      if (v.moves.length) setStarted(true)
      // finished on another device: the result is on the server, so just remember it here (the XP came with it)
      if (v.over && !loadDaily()[key]?.result) save({ picks: [], kind: v.kind, moves: v.moves, result: { points: v.points } })
    }).catch((e) => live && setError((e as Error).message))
    return () => { live = false }
  }, [online, key, tries]) // eslint-disable-line react-hooks/exhaustive-deps

  const move = async (m: number[]): Promise<View | null> => {
    if (!view) return null
    setError('')
    try {
      const v = online ? await dailyPlay(key, m) : localView(view.kind, key, [...view.moves, m])
      setView(v)
      const r: DayRecord = { picks: [], kind: v.kind, moves: v.moves }
      // a beat to see the last guess land before the result
      if (v.over) { save(r); setTimeout(() => finish({ ...r, result: { points: v.points } }), 900) } else save(r)
      return v
    } catch (e) { setError((e as Error).message); return null }
  }

  if (!view) return (
    <div className="daily">
      {error ? (
        <div className="panel pad stack" role="alert">
          <h3>Today's Daily didn't load</h3>
          <p className="small dim">{error} If it keeps happening, the puzzle server may be down for a moment.</p>
          <div><button className="btn primary" onClick={() => { setError(''); setTries((n) => n + 1) }}>Try again</button></div>
        </div>
      ) : <SkeletonRows rows={4} label="Loading today's Daily" />}
    </div>
  )
  const Game = GAME[view.kind]
  const where = online ? 'same puzzle for everyone today' : 'a practice puzzle: log in for the shared one and the table'
  if (!started && !view.over)
    return (
      <div className="daily">
        <div className="screen-head">
          <div className="stack" style={{ gap: 8 }}>
            <span className="label">Daily #{view.number} · {where}</span>
            <h2 className="pz-title">{ICON[view.kind]} {KINDS[view.kind].name}</h2>
            <span className="dim">{HOW[view.kind]} You get one go a day, and it scores out of 9.</span>
          </div>
          <button className="btn primary lg" onClick={() => { setStarted(true); track('daily_start', { number: view.number, kind: view.kind }) }}>Start today's puzzle <ArrowRight weight="bold" /></button>
        </div>
      </div>
    )
  if (view.over && history[key]?.result) {
    const text = shareView(view, streakOf(history, key))
    return (
      <div className="daily">
        {view.points >= 7 && <Confetti />}
        <DayHead kind={view.kind} points={view.points} line={view.summary} text={text} />
        <Game view={view} onMove={async () => null} />
        <DayFooter kind={view.kind} account={online ? account : null} history={history} text={text} onVote={save} />
      </div>
    )
  }
  return (
    <div className="daily">
      <div className="screen-head">
        <div className="stack" style={{ gap: 6 }}>
          <span className="label">Daily #{view.number} · {KINDS[view.kind].blurb}</span>
          <h2 className="pz-title">{ICON[view.kind]} {KINDS[view.kind].name}</h2>
        </div>
      </div>
      <Game view={view} onMove={move} />
      {error && <p className="small" role="alert" style={{ color: 'var(--hot)' }}>{error}</p>}
    </div>
  )
}

/** The big score, the share button and the countdown to tomorrow's puzzle. */
function DayHead({ kind, points, line, text }: { kind: Kind; points: number; line: ReactNode; text: string }) {
  const until = useUntilMidnight()
  const [copied, setCopied] = useState(false)
  const canShare = typeof navigator.share === 'function'
  const share = async () => {
    record({ kind: 'share' })
    track('share', { what: 'daily', kind })
    try {
      if (canShare) await navigator.share({ text })
      else { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1600) }
    } catch { /* share sheet closed */ }
  }
  return (
    <div className="screen-head">
      <div className="stack" style={{ gap: 6 }}>
        <span className="label">Daily #{dailyNumber(dayKey())} · {KINDS[kind].name}</span>
        <h2 className="daily-score"><b className="num">{points}</b>/9</h2>
        <span className="dim">{line}</span>
      </div>
      <div className="stack" style={{ gap: 10, justifyItems: 'end' }}>
        <button className="btn primary lg" onClick={share}>{copied ? <><Check weight="bold" /> Copied</> : canShare ? <><ShareNetwork weight="bold" /> Share</> : <><Copy weight="bold" /> Copy result</>}</button>
        <span className="small dim"><CalendarCheck weight="bold" /> Next Daily in <b className="num">{until}</b></span>
      </div>
    </div>
  )
}

/** Streak, today's table and the vote: the same under every game. account is null when not playing the shared puzzle. */
function DayFooter({ kind, account, history, text, onVote }: { kind: Kind; account: Account | null; history: History; text: string; onVote: (r: DayRecord) => void }) {
  const key = dayKey()
  const streak = streakOf(history, key)
  const draft = kind === 'draft'
  const [board, setBoard] = useState<BoardRow[] | null>(null)
  useEffect(() => { if (account && !draft) dailyBoard(key).then(setBoard).catch(() => setBoard(null)) }, [account, key, draft])
  const last14 = Array.from({ length: 14 }, (_, i) => addDays(key, i - 13))
  return (
    <>
      <Vote kind={kind} account={account} rec={history[key]} onVote={onVote} />
      <div className="daily-intro" style={{ marginTop: 24 }}>
        <div className="panel pad stack">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <span className="label">Your streak</span>
            <span className="streak-line"><Fire weight="fill" /> <b className="num">{streak}</b> day{streak === 1 ? '' : 's'}</span>
          </div>
          <div className="cal" aria-label="Last 14 days">
            {last14.map((k) => {
              const res = history[k]?.result
              return <span key={k} className={`cal-day ${res ? 'on' : ''} ${k === key ? 'today' : ''}`} title={`${k}${res ? `: ${res.points}/9` : ''}`}>{res ? res.points : ''}</span>
            })}
          </div>
          <pre className="share-preview">{text}</pre>
        </div>
        <div className="panel pad stack">
          <span className="label"><Trophy weight="bold" /> Today's table</span>
          {draft && <p className="small dim">No table on Daily Draft days. The score comes from a simulated match the server can't check, so it stays on your device.</p>}
          {!draft && !account && <p className="small dim">Log in to play the shared puzzle. Your score then goes on the table with everyone else's.</p>}
          {!draft && account && !board && <SkeletonRows label="Loading today's table" />}
          {board && board.length === 0 && <p className="small dim">You're the first today.</p>}
          {board && board.length > 0 && (
            <table className="table mini-table">
              <thead><tr><th>#</th><th>Player</th><th>Pts</th></tr></thead>
              <tbody>
                {board.map((b) => (
                  <tr key={b.username} className={b.me ? 'lead' : ''}><td className="num">{b.pos}</td><td>@{b.username}{b.friend && <span className="small dim"> · friend</span>}</td><td><b>{b.points}</b></td></tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </>
  )
}

/** After the Daily: should this game become one of the main modes? One vote per account a day, counted by the server. */
function Vote({ kind, account, rec, onVote }: { kind: Kind; account: Account | null; rec: DayRecord; onVote: (r: DayRecord) => void }) {
  const name = KINDS[kind].name
  const [error, setError] = useState('')
  const vote = async (v: 'main' | 'daily') => {
    setError('')
    try { await dailyVote(dayKey(), v); onVote({ ...rec, vote: v }); track('daily_vote', { kind, vote: v }) } catch (e) { setError((e as Error).message) }
  }
  return (
    <motion.div className="panel pad pz-vote" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.4, duration: 0.45, ease }}>
      {rec.vote ? (
        <p className="pz-voted"><ThumbsUp weight="fill" /> Thanks! You voted to {rec.vote === 'main' ? `make ${name} a main game` : `keep ${name} as a daily`}.</p>
      ) : (
        <>
          <div className="stack" style={{ gap: 4 }}>
            <span className="label">Your say</span>
            <h3>Should {name} be one of the main games?</h3>
            <p className="small dim">{account ? 'The team reads every vote. The most wanted games join the modes on the home screen.' : 'Log in to vote: one vote per account keeps the count fair.'}</p>
            {error && <p className="small" role="alert" style={{ color: 'var(--hot)' }}>{error}</p>}
          </div>
          {account && (
            <div className="row" style={{ gap: 10 }}>
              <button className="btn primary" onClick={() => vote('main')}>Make it a main game</button>
              <button className="btn" onClick={() => vote('daily')}>Keep it as a daily</button>
            </div>
          )}
        </>
      )}
    </motion.div>
  )
}

function DraftDay({ history, save, finish }: { history: History; save: (r: DayRecord) => void; finish: (r: DayRecord) => void }) {
  const key = dayKey()
  const d = dailyFor(key)
  const rec = history[key] ?? { picks: [] }
  const [started, setStarted] = useState(rec.picks.length > 0)
  const [eyeing, setEyeing] = useState<Player | null>(null) // the option under the pointer: its links preview on the pitch
  const picks = rec.picks.map((id) => PLAYERS[id])
  const round = picks.length
  const slots = FORMATIONS[d.formation]
  const streak = streakOf(history, key)

  const team = useMemo(() => {
    const t = dailyTeam(d, [])
    t.picks = slots.map((_, i) => picks[i] ?? null)
    return t
  }, [d, picks.length]) // eslint-disable-line react-hooks/exhaustive-deps

  const choose = (p: Player) => {
    // a card still fading out from the last round (or a double tap) must not count for this one
    if (rec.result || !d.rounds[round]?.some((o) => o.id === p.id)) return
    setEyeing(null)
    sfx.pick()
    const next = [...rec.picks, p.id]
    if (next.length < 11) return save({ picks: next, kind: 'draft' })
    finish({ picks: next, kind: 'draft', result: playDaily(d, next.map((id) => PLAYERS[id])) })
  }

  if (!started)
    return (
      <div className="daily">
        <div className="screen-head">
          <div className="stack" style={{ gap: 8 }}>
            <span className="label">Daily Draft #{d.number} · same puzzle for everyone today</span>
            <h2>Eleven picks. Three matches.</h2>
            <span className="dim">Each round you get three players for one slot. Then your XI takes on three legends sides, each tougher than the last. You get one go a day.</span>
          </div>
          <button className="btn primary lg" onClick={() => { setStarted(true); track('daily_start', { number: d.number, kind: 'draft' }) }}>Start today's draft <ArrowRight weight="bold" /></button>
        </div>
        <div className="daily-intro">
          <div className="panel pad stack">
            <span className="label">Today's rule</span>
            <h3>{d.rule.name}</h3>
            <p className="dim">{d.rule.desc}</p>
            <span className="label">Formation</span>
            <h3 className="num">{d.formation}</h3>
            {streak > 0 && <p className="streak-line"><Fire weight="fill" /> {streak}-day streak. Play today to keep it.</p>}
          </div>
          <div className="panel pad stack">
            <span className="label">You'll face</span>
            {d.opponents.map((o, i) => (
              <div key={o.name} className="opp-row">
                <span className="opp-step num">{i + 1}</span>
                <div><b>{o.name}</b><span className="small dim">{OPP_LABELS[i]} · {o.picks.slice(8).map((p) => p!.name).join(', ')}</span></div>
              </div>
            ))}
            <p className="small dim">Points: 3 for a win, 2 for a win on penalties, 1 for a penalty defeat. 9 is perfect.</p>
          </div>
        </div>
      </div>
    )

  const pos = slots[round].pos
  const linksOf = (p: Player) => picks.filter((m) => m.nation === p.nation || m.clubs.some((c) => p.clubs.includes(c)))
  return (
    <div className="daily">
      <div className="screen-head">
        <div className="stack" style={{ gap: 6 }}>
          <span className="label">Daily Draft #{d.number} · {d.rule.name} · round {round + 1} of 11</span>
          <h2>Pick your {pos}.</h2>
        </div>
        <div className="daily-dots" aria-label={`${round} of 11 picked`}>
          {slots.map((_, i) => <span key={i} className={i < round ? 'done' : i === round ? 'on' : ''} />)}
        </div>
      </div>
      <div className="daily-pick">
        <AnimatePresence mode="wait">
          <motion.div key={round} className="daily-options" initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -12 }} transition={{ duration: 0.35, ease }}>
            {d.rounds[round].map((p, k) => {
              const links = linksOf(p)
              return (
                <motion.button key={p.id} className="daily-option" onClick={() => choose(p)} onPointerEnter={() => setEyeing(p)} onPointerLeave={() => setEyeing(null)} onFocus={() => setEyeing(p)} onBlur={() => setEyeing(null)} initial={{ opacity: 0, y: 30 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: k * 0.07, duration: 0.4, ease }}>
                  <PlayerCard p={p} ovr={effectiveOvr(p, pos)} tilt={false} />
                  <span className="daily-links small">
                    {links.length > 0 && <><Link weight="bold" /> Links with {links.map((l) => surname(l.name)).join(', ')}</>}
                  </span>
                </motion.button>
              )
            })}
          </motion.div>
        </AnimatePresence>
        <div className="daily-pitch">
          <Pitch team={team} active={round} ghost={eyeing} compact footer={false} />
          <p className="link-key"><span><i />no link</span><span><i className="on" />same league or era</span><span><i className="strong" />same club or country</span></p>
        </div>
      </div>
    </div>
  )
}

function DailyResult({ account, history, onVote }: { account: Account | null; history: History; onVote: (r: DayRecord) => void }) {
  const key = dayKey()
  const d = dailyFor(key)
  const rec = history[key]
  const r = rec.result as DraftResult
  const picks = rec.picks.map((id) => PLAYERS[id])
  const team = useMemo(() => dailyTeam(d, picks), [d]) // eslint-disable-line react-hooks/exhaustive-deps
  const best = useMemo(() => bestRating(d), [d])
  const [watch, setWatch] = useState<number | null>(null)

  if (watch !== null)
    return (
      <div className="stack">
        <button className="btn ghost sm" style={{ justifySelf: 'start' }} onClick={() => setWatch(null)}><ArrowLeft weight="bold" /> Back to today's result</button>
        <Match result={playDailyMatch(d, team, watch)} teams={[team, d.opponents[watch]]} seats={[0, 1]} kicker={`Daily #${d.number} · ${OPP_LABELS[watch]}`} onFinish={() => setWatch(null)} />
      </div>
    )

  const text = shareText(d, r, streakOf(history, key))
  return (
    <div className="daily">
      {r.points >= 6 && <Confetti />}
      <DayHead kind="draft" points={r.points} text={text} line={<>{d.rule.name} · XI rating <b className="num">{r.rating}</b> · best possible today <b className="num">{best}</b></>} />

      <div className="daily-results">
        {d.opponents.map((o, i) => {
          const out = OUTCOME[r.outcomes[i]]
          return (
            <motion.div key={o.name} className={`panel pad daily-match ${out.cls}`} initial={{ opacity: 0, y: 30 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.15 + i * 0.25, duration: 0.5, ease }}>
              <span className="label">{OPP_LABELS[i]}</span>
              <b className="daily-opp">{o.name}</b>
              <span className="daily-sc num">{r.scores[i][0]}–{r.scores[i][1]}{r.pens[i] && <small> ({r.pens[i]![0]}–{r.pens[i]![1]} pens)</small>}</span>
              <span className={`outcome ${out.cls}`}>{out.label}</span>
              <button className="btn ghost sm" onClick={() => setWatch(i)}><Play weight="fill" /> Watch</button>
            </motion.div>
          )
        })}
      </div>

      <DayFooter kind="draft" account={account} history={history} text={text} onVote={onVote} />
      <div className="daily-xi">
        <span className="label">Your XI today</span>
        <Pitch team={team} compact footer={false} />
      </div>
    </div>
  )
}
