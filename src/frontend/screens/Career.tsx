import { useEffect, useMemo, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { ArrowClockwise, ArrowLeft, ArrowRight, ArrowsLeftRight, Play, Trophy } from '@phosphor-icons/react'
import Seg from '../components/Seg'
import { Confetti } from '../components/Atmosphere'
import ShareResult from '../components/ShareResult'
import { careerWinner, opponentTeam, simulateSeason, TROPHIES, TROPHY_NAME, trophiesOf, type SeasonResult, type Tie, type Trophy as TrophyId } from '../../game/engine/career'
import { CAREER } from '../../game/engine/config'
import { slotsOf, type Team } from '../../game/engine/draft'
import { effectiveOvr } from '../../game/engine/position'
import { surname } from '../../game/data/players'
import { usePersist } from '../../game/engine/persist'
import { simulateMatch } from '../../game/engine/sim'
import type { ResultCard } from '../../game/engine/shareCard'
import { HostOnly, useOnline } from '../online'
import Match from './Match'

type Props = { teams: Team[]; onLineup: (i: number, t: Team) => void; kicker: string; onChampion: (seat: number, how: 'set' | 'most') => void; onRematch: () => void; onReset: () => void; resetLabel: string }
type Watch = { who: number; season: number; tie: Tie }
const CUPS = [['shield', 'Community Shield'], ['super', 'UEFA Super Cup'], ['fa', 'FA Cup'], ['efl', 'Carabao Cup'], ['ucl', 'Champions League']] as const
const SHORT: Record<TrophyId, string> = { pl: 'PL', fa: 'FA', efl: 'EFL', shield: 'CS', ucl: 'UCL', super: 'USC' }

const score = (t: Tie) => `${t.score[0]}-${t.score[1]}${t.pens ? ` (${t.pens[0]}-${t.pens[1]} pens)` : ''}${t.aggregate ? ' agg' : ''}`

export default function Career({ teams, onLineup, kicker, onChampion, onRematch, onReset, resetLabel }: Props) {
  // shared: every device rebuilds the identical careers from the seed
  const [seed] = usePersist('career:seed', () => Date.now() % 1_000_000)
  const [played, setPlayed] = usePersist('career:played', 0)
  const [tab, setTab] = useState(1)
  const [watch, setWatch] = useState<Watch | null>(null)
  // each season is played with the line-ups as they were then; changes between seasons only affect what's still to come
  const [used, setUsed] = usePersist<Team[][]>('career:used', [])
  const [editing, setEditing] = useState<number | null>(null)
  const o = useOnline()
  const careers = useMemo(() => teams.map((t, i) => {
    const out: SeasonResult[] = []
    for (let s = 1; s <= CAREER.seasons; s++) out.push(simulateSeason(used[s - 1]?.[i] ?? t, s, out.at(-1) ?? null, seed + i * 104_729 + s * 7919))
    return out
  }), [teams, used, seed])
  const shown = careers.map((c) => c.slice(0, played))
  const verdict = played ? careerWinner(shown, played) : null

  useEffect(() => { if (verdict) onChampion(verdict.winner, verdict.how) }, [verdict?.winner]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (played) setTab(played) }, [played])

  if (editing !== null)
    return <LineupEditor team={teams[editing]} season={played + 1} onDone={(t) => { if (t) onLineup(editing, t); setEditing(null) }} />

  if (watch) {
    const club = teams[watch.who]
    const opp = opponentTeam(watch.tie.opp, watch.tie.oppOvr)
    const result = simulateMatch(club, opp, watch.tie.seed!)
    return (
      <div className="stack">
        <button className="btn ghost sm" style={{ justifySelf: 'start' }} onClick={() => setWatch(null)}><ArrowLeft weight="bold" /> Back to the season</button>
        <Match result={result} teams={[club, opp]} seats={[watch.who, (watch.who + 1) % 4]} kicker={`${kicker} · Season ${watch.season} · ${watch.tie.round}`} onFinish={() => setWatch(null)} />
      </div>
    )
  }

  const card: ResultCard | null = verdict && {
    kicker: `${kicker} · ${verdict.how === 'set' ? `Full set in season ${verdict.season}` : `After ${played} seasons`}`,
    rows: teams.map((t, i) => ({ name: t.name, value: `${trophiesOf(shown[i]).length}`, win: i === verdict.winner })).sort((a, b) => Number(b.value) - Number(a.value)),
    lists: [{ title: 'Trophy cabinets', items: teams.map((t, i) => `${t.name}: ${trophiesOf(shown[i]).map((x) => SHORT[x]).join(', ') || 'nothing'}`) }],
    star: `${teams[verdict.winner].name} ${verdict.how === 'set' ? 'won everything' : 'won the most'}`,
  }

  return (
    <div className="career">
      <div className="screen-head">
        <div className="stack" style={{ gap: 6 }}>
          <span className="label">Team of Winners · {played === 0 ? 'Pre-season' : `Season ${played} of ${CAREER.seasons}`}</span>
          <h2>{verdict ? `${teams[verdict.winner].name} ${verdict.how === 'set' ? 'won everything.' : 'win the race.'}` : 'Six trophies. Three seasons.'}</h2>
          {!verdict && <span className="dim">First club to win all six at least once takes it. Nobody manages it? Most trophies wins.</span>}
        </div>
        {!verdict && (
          <HostOnly note="The host plays the next season">
            <button className="btn primary lg" onClick={() => { setUsed([...used.slice(0, played), teams]); setPlayed(played + 1) }}><Play weight="fill" /> Play season {played + 1}</button>
          </HostOnly>
        )}
      </div>

      {verdict && <Confetti />}
      {verdict && card && (
        <motion.div className="champ-actions row" initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} style={{ justifyContent: 'flex-start', marginTop: 0, marginBottom: 20 }}>
          <HostOnly note="Waiting for the host to start a rematch"><button className="btn primary lg" onClick={onRematch}><ArrowClockwise weight="bold" /> Rematch</button></HostOnly>
          <ShareResult card={card} />
          <button className="btn ghost" onClick={onReset}>{resetLabel}</button>
        </motion.div>
      )}

      <div className="race">
        {teams.map((t, i) => {
          const won = trophiesOf(shown[i])
          return (
            <motion.div key={i} className={`panel pad race-row ${verdict?.winner === i ? 'lead' : ''}`} layout>
              <div className="race-name">
                <b>{t.name}</b><span className="dim small">{won.length} troph{won.length === 1 ? 'y' : 'ies'}</span>
                {played > 0 && !verdict && (!o.online || o.mySeat === i) && (
                  <button className="btn ghost sm" onClick={() => setEditing(i)}><ArrowsLeftRight weight="bold" /> Change line-up</button>
                )}
              </div>
              <div className="cabinet">
                {TROPHIES.map((k) => {
                  const times = won.filter((x) => x === k).length
                  return (
                    <span key={k} className={`cup ${times ? 'on' : ''}`} title={TROPHY_NAME[k]}>
                      <Trophy weight={times ? 'fill' : 'regular'} />
                      <i>{SHORT[k]}</i>
                      {times > 1 && <em className="num">×{times}</em>}
                    </span>
                  )
                })}
              </div>
            </motion.div>
          )
        })}
      </div>

      {played > 0 && (
        <div className="stack" style={{ gap: 16, marginTop: 24 }}>
          {played > 1 && <Seg id="career-season" options={Array.from({ length: played }, (_, k) => k + 1)} value={tab} onChange={setTab} label={(s) => `Season ${s}`} />}
          <AnimatePresence mode="wait">
            <motion.div key={tab} className="formations" initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
              {teams.map((t, i) => <SeasonPanel key={i} club={t.name} s={careers[i][tab - 1]} onWatch={(tie) => setWatch({ who: i, season: tab, tie })} />)}
            </motion.div>
          </AnimatePresence>
        </div>
      )}
    </div>
  )
}

function SeasonPanel({ club, s, onWatch }: { club: string; s: SeasonResult; onWatch: (t: Tie) => void }) {
  const you = s.table.findIndex((r) => r.you)
  const rows = s.table.map((r, i) => [r, i] as const).filter(([, i]) => i < 5 || Math.abs(i - you) <= 1)
  return (
    <div className="panel pad stack season-panel">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h3>{club}</h3>
        <span className="num dim small">Team rating {s.strength}</span>
      </div>
      {s.trophies.length > 0 && <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>{s.trophies.map((k) => <span key={k} className="won-chip"><Trophy weight="fill" /> {TROPHY_NAME[k]}</span>)}</div>}
      <table className="table mini-table">
        <thead><tr><th>#</th><th>Premier League</th><th>P</th><th>GD</th><th>Pts</th></tr></thead>
        <tbody>
          {rows.map(([r, i]) => (
            <tr key={r.name} className={r.you ? 'lead' : ''}><td>{i + 1}</td><td>{r.name}</td><td>{r.p}</td><td>{r.gf - r.ga > 0 ? '+' : ''}{r.gf - r.ga}</td><td><b>{r.pts}</b></td></tr>
          ))}
        </tbody>
      </table>
      {CUPS.map(([k, name]) => {
        const ties = s.cups[k]
        if (!ties) return null
        return (
          <div key={k} className="cup-path">
            <span className="label">{name}{k === 'ucl' && s.uclPhase ? ` · league phase ${s.uclPhase.pts} pts` : ''}</span>
            {ties.length === 0 && <span className="small dim">Out in the league phase.</span>}
            <div className="ties">
              {ties.map((t, j) => (
                <span key={j} className={`tie ${t.won ? 'w' : 'l'}`}>
                  <b>{t.round}</b> {t.won ? 'W' : 'L'} {score(t)} v {t.opp}
                  {t.seed !== undefined && <button className="btn ghost sm" onClick={() => onWatch(t)}><Play weight="fill" /> Watch</button>}
                </span>
              ))}
            </div>
          </div>
        )
      })}
      {!s.cups.ucl && <span className="small dim">No Champions League this season (finish top {CAREER.uclQualify} to qualify).</span>}
      <span className="small dim"><ArrowRight weight="bold" /> Finished {you + 1}{['st', 'nd', 'rd'][you] ?? 'th'} in the league.</span>
    </div>
  )
}

/** Between seasons: tap a starter, then a sub, to swap them. */
function LineupEditor({ team, season, onDone }: { team: Team; season: number; onDone: (t: Team | null) => void }) {
  const [t, setT] = useState(team)
  const [sel, setSel] = useState<number | null>(null) // starter slot picked first
  const slots = slotsOf(t)
  const swap = (b: number) => {
    if (sel === null) return
    const picks = [...t.picks], bench = [...t.bench]
    const starter = picks[sel]!
    picks[sel] = bench[b]
    bench[b] = starter
    setT({ ...t, picks, bench })
    setSel(null)
  }
  const xiAvg = Math.round(t.picks.reduce((a, p, i) => a + (p ? effectiveOvr(p, slots[i].pos) : 0), 0) / t.picks.length)
  return (
    <div className="stack lineup-edit">
      <div className="screen-head">
        <div className="stack" style={{ gap: 6 }}>
          <span className="label">{t.name} · before season {season}</span>
          <h2>Change your line-up</h2>
          <span className="dim">{sel === null ? 'Tap a starter you want to take out.' : `Now tap the sub to bring on for ${surname(t.picks[sel]!.name)} at ${slots[sel].pos}.`} The number is how good he is in that slot.</span>
        </div>
        <div className="row">
          <button className="btn ghost" onClick={() => onDone(null)}>Cancel</button>
          <button className="btn primary lg" onClick={() => onDone(t)}>Save line-up</button>
        </div>
      </div>
      <div className="lineup-cols">
        <div className="panel pad stack">
          <h3>Starting XI <span className="num dim small">avg {xiAvg}</span></h3>
          {t.picks.map((p, i) => p && (
            <button key={i} className={`lineup-row ${sel === i ? 'on' : ''}`} onClick={() => setSel(sel === i ? null : i)} aria-pressed={sel === i}>
              <span className="lu-pos">{slots[i].pos}</span><span className="lu-name">{p.name}</span><b className="num">{effectiveOvr(p, slots[i].pos)}</b>
            </button>
          ))}
        </div>
        <div className="panel pad stack">
          <h3>Bench</h3>
          {t.bench.map((p, b) => (
            <button key={p.id} className="lineup-row" disabled={sel === null} onClick={() => swap(b)}>
              <span className="lu-pos">{p.positions[0]}</span><span className="lu-name">{p.name}</span>
              <b className="num">{sel === null ? p.ovr : effectiveOvr(p, slots[sel].pos)}</b>
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
