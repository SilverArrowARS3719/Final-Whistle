import { Fragment, useMemo, useState, type KeyboardEvent } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { ArrowDown, ArrowUp, Check, MagnifyingGlass, Shuffle, X } from '@phosphor-icons/react'
import { PLAYERS, surname, type Player } from '../../game/data/players'
import { findPlayers, MISTAKES, type GridView, type GroupsView, type LegendView, type View } from '../../game/engine/puzzles'
import { sfx } from '../../game/engine/sfx'
import PlayerCard from '../components/PlayerCard'

// The three puzzle games of the Daily. They only draw what the view says (from the server when signed in, so
// the answers never reach the app before the puzzle is over) and hand each guess back; the reply is the new view.
type Props<V extends View> = { view: V; onMove: (m: number[]) => Promise<View | null> }
const ease = [0.16, 1, 0.3, 1] as const

/** Type a name, pick from the list. Arrow keys and Enter work too. */
function PlayerSearch({ skip, onPick, label, disabled }: { skip: Set<number>; onPick: (p: Player) => void; label: string; disabled?: boolean }) {
  const [q, setQ] = useState('')
  const [hi, setHi] = useState(0)
  const found = useMemo(() => findPlayers(q, skip), [q, skip])
  const choose = (p: Player) => { setQ(''); setHi(0); onPick(p) }
  const keys = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setHi((h) => Math.min(h + 1, found.length - 1)) }
    if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)) }
    if (e.key === 'Enter' && found[hi]) { e.preventDefault(); choose(found[hi]) }
  }
  return (
    <div className="pz-search">
      <label className="own-search">
        <MagnifyingGlass weight="bold" aria-hidden />
        <input value={q} onChange={(e) => { setQ(e.target.value); setHi(0) }} onKeyDown={keys} placeholder="Type a player's name" aria-label={label} disabled={disabled}
          role="combobox" aria-expanded={found.length > 0} aria-controls="pz-results" aria-activedescendant={found[hi] ? `pz-r${found[hi].id}` : undefined}
          autoFocus autoComplete="off" spellCheck={false} />
      </label>
      {found.length > 0 && (
        <ul id="pz-results" role="listbox" className="pz-results">
          {found.map((p, i) => (
            <li key={p.id} id={`pz-r${p.id}`} role="option" aria-selected={i === hi}>
              <button type="button" tabIndex={-1} onClick={() => choose(p)} onPointerEnter={() => setHi(i)}>{p.name}</button>
            </li>
          ))}
        </ul>
      )}
      {q.trim().length > 1 && !found.length && <p className="small dim">No player by that name in the game.</p>}
    </div>
  )
}

// ---------- Mystery Legend ----------
export function Legend({ view, onMove }: Props<LegendView>) {
  const [busy, setBusy] = useState(false)
  const guessed = useMemo(() => new Set(view.guesses.map((g) => g.id)), [view.guesses])
  const answer = view.answer !== undefined ? PLAYERS[view.answer] : null
  const guess = async (p: Player) => { sfx.pick(); setBusy(true); await onMove([p.id]); setBusy(false) }
  return (
    <div className="pz">
      {answer ? (
        <div className="pz-answer">
          <PlayerCard p={answer} tilt={false} />
          <span className="small dim">{answer.nation} · {answer.positions[0]} · prime in the {answer.era} · {answer.clubs.join(', ')}</span>
        </div>
      ) : !view.over && (
        <>
          <PlayerSearch skip={guessed} onPick={guess} label="Guess the mystery legend" disabled={busy} />
          <p className="small dim"><b className="num">{view.left}</b> {view.left === 1 ? 'guess' : 'guesses'} left. <span className="pz-key yes">Green</span> is right, <span className="pz-key close">amber</span> is close, and arrows point towards the answer.</p>
        </>
      )}
      <ol className="pz-guesses" aria-label="Your guesses">
        <AnimatePresence initial={false}>
          {[...view.guesses].reverse().map((g) => (
            <motion.li key={g.id} className={g.right ? 'right' : ''} initial={{ opacity: 0, y: -12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35, ease }}>
              <b className="pz-gname">{PLAYERS[g.id]?.name}{g.right && <Check weight="bold" aria-label="right" />}</b>
              <div className="pz-clues">
                {g.clues.map((c) => (
                  <span key={c.label} className={`pz-clue ${c.hint}`}>
                    <small>{c.label}</small>
                    <span>{c.value}{c.arrow === 'up' && <ArrowUp weight="bold" aria-label="answer is higher" />}{c.arrow === 'down' && <ArrowDown weight="bold" aria-label="answer is lower" />}</span>
                  </span>
                ))}
              </div>
            </motion.li>
          ))}
        </AnimatePresence>
      </ol>
    </div>
  )
}

// ---------- The Grid ----------
export function GridGame({ view, onMove }: Props<GridView>) {
  const [open, setOpen] = useState<number | null>(null)
  const [miss, setMiss] = useState('')
  const [busy, setBusy] = useState(false)
  const used = useMemo(() => new Set(view.cells.filter((c): c is number => c !== null)), [view.cells])
  const label = (cell: number) => `${view.rows[Math.floor(cell / 3)]} × ${view.cols[cell % 3]}`
  const guess = async (p: Player) => {
    if (open === null) return
    const cell = open
    setOpen(null); setBusy(true)
    const next = await onMove([cell, p.id])
    setBusy(false)
    if (!next || next.kind !== 'grid') return
    const ok = next.cells[cell] === p.id
    if (ok) sfx.pick(); else sfx.kick()
    setMiss(ok ? '' : `${p.name} doesn't fit ${label(cell)}.`)
  }
  return (
    <div className="pz">
      <div className="pz-grid">
        <span aria-hidden />
        {view.cols.map((c) => <span key={c} className="pz-head">{c}</span>)}
        {view.rows.map((r, ri) => (
          <Fragment key={r}>
            <span className="pz-head side">{r}</span>
            {[0, 1, 2].map((ci) => {
              const cell = ri * 3 + ci
              const id = view.cells[cell]
              const example = view.examples?.[cell]
              return (
                <button key={cell} type="button" className={`pz-cell ${id !== null ? 'filled' : ''} ${open === cell ? 'on' : ''}`} disabled={view.over || busy || id !== null}
                  aria-label={id !== null ? `${label(cell)}: ${PLAYERS[id].name}` : label(cell)}
                  onClick={() => { setOpen(open === cell ? null : cell); setMiss('') }}>
                  {id !== null ? <b>{surname(PLAYERS[id].name)}</b> : example != null ? <small>e.g. {surname(PLAYERS[example].name)}</small> : <span className="pz-plus" aria-hidden>+</span>}
                </button>
              )
            })}
          </Fragment>
        ))}
      </div>
      {!view.over && open === null && <p className="small dim"><b className="num">{view.left}</b> {view.left === 1 ? 'guess' : 'guesses'} left. Tap a square, then name a player who played for the club on the left and fits the column. Each player only once.</p>}
      {miss && <p className="small pz-miss" role="alert">{miss}</p>}
      {!view.over && open !== null && (
        <div className="pz-ask">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <span className="label">{label(open)}</span>
            <button type="button" className="btn ghost sm" onClick={() => setOpen(null)}><X weight="bold" /> Cancel</button>
          </div>
          <PlayerSearch skip={used} onPick={guess} label={`A player for ${label(open)}`} />
        </div>
      )}
    </div>
  )
}

// ---------- Four Fours ----------
export function Groups({ view, onMove }: Props<GroupsView>) {
  const [order, setOrder] = useState(view.tiles)
  const [sel, setSel] = useState<number[]>([])
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const solved = new Set(view.found.flatMap((g) => g.ids))
  const all = view.groups ?? view.found
  const shown = view.groups ? [...view.found, ...view.groups.filter((g) => !view.found.some((f) => f.label === g.label))] : view.found
  const colour = (label: string) => Math.max(0, all.findIndex((g) => g.label === label))
  const toggle = (id: number) => { setMsg(''); setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : s.length < 4 ? [...s, id] : s)) }
  const submit = async () => {
    if (view.moves.some((m) => m.length === 4 && m.every((id) => sel.includes(id)))) return setMsg('You already tried those four.')
    setBusy(true)
    const next = await onMove(sel)
    setBusy(false)
    if (!next || next.kind !== 'groups') return
    const away = next.away ?? 0
    if (away === 4) sfx.pick(); else sfx.kick()
    setMsg(away === 4 ? '' : away === 3 ? 'One away…' : 'Not a group.')
    setSel([])
  }
  return (
    <div className="pz">
      <div className="pz-solved">
        {shown.map((g) => (
          <motion.div key={g.label} className={`pz-group g${colour(g.label)}`} initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.35, ease }}>
            <b>{g.label}</b>
            <span>{g.ids.map((id) => PLAYERS[id].name).join(', ')}</span>
          </motion.div>
        ))}
      </div>
      {!view.over && (
        <>
          <div className="pz-tiles">
            {order.filter((id) => !solved.has(id)).map((id) => (
              <button key={id} type="button" className={`pz-tile ${sel.includes(id) ? 'on' : ''}`} aria-pressed={sel.includes(id)} disabled={busy} onClick={() => toggle(id)}>{PLAYERS[id].name}</button>
            ))}
          </div>
          <div className="row pz-bar">
            <span className="small dim pz-lives" aria-label={`${MISTAKES - view.mistakes} mistakes left`}>
              Mistakes left {Array.from({ length: MISTAKES }, (_, i) => <i key={i} className={i < MISTAKES - view.mistakes ? 'on' : ''} />)}
            </span>
            <button type="button" className="btn ghost sm" onClick={() => setOrder((o) => [...o].sort(() => Math.random() - 0.5))}><Shuffle weight="bold" /> Shuffle</button>
            <button type="button" className="btn ghost sm" onClick={() => setSel([])} disabled={!sel.length}>Clear</button>
            <button type="button" className="btn primary sm" onClick={submit} disabled={busy || sel.length !== 4}>Submit</button>
          </div>
          <p className="small dim">Find four players who share something: a club, a country, an era or a trophy. Every player fits exactly one group.</p>
        </>
      )}
      {msg && <p className="small pz-miss" role="status">{msg}</p>}
    </div>
  )
}
