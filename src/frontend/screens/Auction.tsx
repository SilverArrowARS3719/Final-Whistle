import { useEffect, useRef, useState } from 'react'
import { motion } from 'motion/react'
import { ArrowRight, CaretDown, Crown, Gavel, HandPalm, Info, Question } from '@phosphor-icons/react'
import { PLAYERS, type Player } from '../../game/data/players'
import PlayerCard from '../components/PlayerCard'
import { AUCTION } from '../../game/engine/config'
import { bestSlot, freeFill, lotChoices, maxBid, nextBidder, nextNominator, openSlots, type AuctionKind } from '../../game/engine/auction'
import { slotsOf, type Team } from '../../game/engine/draft'
import { effectiveOvr } from '../../game/engine/position'
import { usePersist } from '../../game/engine/persist'
import { makeRng } from '../../game/engine/rng'
import { sfx } from '../../game/engine/sfx'
import { budgetFor } from './SizePick'
import { HostOnly, Turn, useIsHost } from '../online'

// How it works, like a fantasy auction draft: teams take turns to put a player up (nominate), the nominator
// opens at the minimum bid, then bidding goes round the table. On your turn you raise or pass; passing only
// takes you out of this player. When everyone else has passed, the top bidder wins him.

type Props = { teams: Team[]; order: number[]; kind: AuctionKind; onDone: (teams: Team[], gone: Set<number>) => void }
type Phase = 'nominate' | 'bidding' | 'sold' | 'free'
type Sale = { winner: number; price: number; slot: number }
const money = (m: number) => `£${m % 1 ? m.toFixed(1) : m}M`
const RAISES = [0.5, 1, 2, 5]
const rng = makeRng(Date.now())
const HELP_KEY = 'auction-help-seen'
const helpSeen = () => { try { return localStorage.getItem(HELP_KEY) === '1' } catch { return false } }

function HowItWorks() {
  const [open, setOpen] = useState(() => !helpSeen())
  const toggle = () => {
    setOpen(!open)
    try { localStorage.setItem(HELP_KEY, '1') } catch { /* private mode: it just opens again next time */ }
  }
  return (
    <div className={`panel auction-help ${open ? 'open' : ''}`}>
      <button className="auction-help-head" onClick={toggle} aria-expanded={open}>
        <Info weight="fill" /> How the auction works <CaretDown weight="bold" className="caret" />
      </button>
      {open && (
        <ol>
          <li><b>Take turns to nominate.</b> Each turn one team picks a player to put up for auction. That team opens the bidding at {money(AUCTION.minBid)}.</li>
          <li><b>Bid or pass.</b> Bidding goes round the table. On your turn, raise the price or pass. Passing only takes you out of <i>this</i> player; you can bid on the next one.</li>
          <li><b>Last bidder standing wins.</b> When everyone else has passed, the top bid buys him. He goes into the empty slot in your team he suits best.</li>
          <li><b>Mind your money.</b> Your max bid always keeps {money(AUCTION.minBid)} back for each of your other empty slots, so you can always finish your team.</li>
        </ol>
      )}
    </div>
  )
}

export default function Auction({ teams: start, order, kind, onDone }: Props) {
  const size = start[0].picks.length as 5 | 7
  const blind = kind === 'blind'
  const [teams, setTeams] = usePersist('auction:teams', start)
  const [budgets, setBudgets] = usePersist('auction:budgets', start.map(() => budgetFor(size)))
  const [gone] = usePersist<number[]>('auction:gone', [])
  const [lot, setLot] = usePersist<Player | null>('auction:lot', null)
  const [choices, setChoices] = usePersist<Player[]>('auction:choices', [])
  const [nom, setNom] = usePersist<number | null>('auction:nom', null)
  const [phase, setPhase] = usePersist<Phase>('auction:phase', 'nominate')
  const [active, setActive] = usePersist<number[]>('auction:active', [])
  const [passed, setPassed] = usePersist<number[]>('auction:passed', [])
  const [leader, setLeader] = usePersist<number | null>('auction:leader', null)
  const [price, setPrice] = usePersist('auction:price', 0)
  const [turn, setTurn] = usePersist('auction:turn', 0)
  const [free, setFree] = usePersist<{ team: number; p: Player }[]>('auction:free', [])
  const [sale, setSale] = usePersist<Sale | null>('auction:sale', null)
  const [lots, setLots] = usePersist('auction:lots', 0)

  const finished = useRef(false)
  const isHost = useIsHost()
  const available = (ts: Team[]) => {
    const used = new Set([...gone, ...ts.flatMap((t) => t.picks.filter(Boolean).map((p) => p!.id))])
    return PLAYERS.filter((p) => !used.has(p.id))
  }
  const cap = (ts: Team[], bs: number[], i: number) => maxBid(bs[i], ts[i])

  // Next nomination, or free players when bidding no longer makes sense (only one team still needs players).
  const openLot = (ts: Team[], bs: number[], lastNom: number | null) => {
    const need = order.filter((i) => openSlots(ts[i]).length)
    if (!need.length) {
      if (!finished.current) onDone(ts, new Set(gone)) // a double-tap on the last "Next player" must not finish twice
      finished.current = true
      return
    }
    setTeams(ts)
    setBudgets(bs)
    if (need.length === 1) {
      const r = freeFill(ts, need, available(ts), rng)
      setTeams(r.teams)
      setFree(r.given)
      setPhase('free')
      return
    }
    const n = nextNominator(order, ts, lastNom)!
    setNom(n)
    setChoices(lotChoices(ts[n], available(ts), rng))
    setLot(null)
    setSale(null)
    setPhase('nominate')
    sfx.flip()
  }

  // first visit opens the first nomination; after a refresh the saved state is kept
  useEffect(() => {
    // one device deals the choices; 'lot' is a save from the old auction screen
    if (isHost && ((phase === 'nominate' && !choices.length) || (phase as string) === 'lot')) openLot(teams, budgets, nom)
  }, [])

  const sell = (winner: number, at: number, ts = teams) => {
    setSale({ winner, price: at, slot: bestSlot(ts[winner], lot!) })
    setPhase('sold')
    sfx.sold()
  }

  // the nominator opens at the minimum bid; teams that can't go higher are out straight away
  const nominate = (p: Player) => {
    if (nom === null) return
    setLot(p)
    setLots(lots + 1)
    const open = AUCTION.minBid
    const act = order.filter((i) => openSlots(teams[i]).length && (i === nom || cap(teams, budgets, i) >= open + AUCTION.step))
    setActive(act)
    setPassed([])
    setLeader(nom)
    setPrice(open)
    const next = nextBidder(order, act, nom, nom)
    if (next === null) {
      setSale({ winner: nom, price: open, slot: bestSlot(teams[nom], p) })
      setPhase('sold')
      sfx.sold()
      return
    }
    setTurn(next)
    setPhase('bidding')
    sfx.flip()
  }

  const raise = (to: number) => {
    setPrice(to)
    setLeader(turn)
    // anyone who can't afford to go higher drops out on their own
    const act = active.filter((i) => i === turn || cap(teams, budgets, i) >= to + AUCTION.step)
    setActive(act)
    const next = nextBidder(order, act, turn, turn)
    if (next !== null) return setTurn(next)
    sell(turn, to)
  }
  const pass = () => {
    const act = active.filter((i) => i !== turn)
    setActive(act)
    setPassed([...passed, turn])
    const next = nextBidder(order, act, leader, turn)
    if (next !== null) return setTurn(next)
    sell(leader!, price)
  }

  // the sale applied to teams and budgets: shown on the board straight away, saved when the next lot opens
  const sold = phase === 'sold' && sale && lot ? {
    ts: teams.map((t, i) => (i === sale.winner ? { ...t, picks: t.picks.map((x, j) => (j === sale.slot ? lot : x)) } : t)),
    bs: budgets.map((b, i) => (i === sale.winner ? Math.round((b - sale.price) * 10) / 10 : b)),
  } : null
  const afterSale = () => { if (sold) openLot(sold.ts, sold.bs, nom) }
  const boardTeams = sold?.ts ?? teams
  const boardBudgets = sold?.bs ?? budgets

  // whose status to show on each row of the board
  const status = (i: number): [string, string] | null => {
    if (!openSlots(teams[i]).length) return ['Full', 'muted']
    if (phase === 'nominate' && i === nom) return ['Nominating', 'turn']
    if (phase !== 'bidding') return null
    if (i === turn) return ['Their turn', 'turn']
    if (i === leader) return ['Top bid', 'lead']
    if (passed.includes(i)) return ['Passed', 'muted']
    if (!active.includes(i)) return ["Can't afford", 'muted']
    return ['In', '']
  }

  const board = (
    <div className="panel pad auction-board">
      <div className="ab-head small dim"><span>Team</span><span>Budget · max bid</span></div>
      {order.map((i) => {
        const st = status(i)
        return (
          <div key={i} className={`ab-row ${st?.[1] === 'turn' ? 'turn' : ''} ${st?.[1] === 'lead' ? 'leading' : ''}`}>
            <span className="ab-name">{teams[i].name} {st && <span className={`ab-chip ${st[1]}`}>{st[1] === 'lead' && <Crown weight="fill" />}{st[0]}</span>}</span>
            <span className="num ab-money">{money(boardBudgets[i])}{openSlots(boardTeams[i]).length > 0 && <span className="dim small"> · max {money(cap(boardTeams, boardBudgets, i))}</span>}</span>
            <div className="ab-bar"><motion.span animate={{ width: `${(boardBudgets[i] / budgetFor(size)) * 100}%` }} /></div>
            <div className="ab-slots">
              {slotsOf(boardTeams[i]).map((s, j) => (
                <span key={j} className={boardTeams[i].picks[j] ? 'on' : ''} title={boardTeams[i].picks[j]?.name ?? `${s.pos}: empty`}>{boardTeams[i].picks[j]?.ovr ?? s.pos}</span>
              ))}
            </div>
          </div>
        )
      })}
    </div>
  )
  const side = <div className="stack">{board}<HowItWorks /></div>

  if (phase === 'free')
    return (
      <div className="split">
        <div className="stack">
          <h2>Free players</h2>
          <p className="dim">Only one team still had empty slots, so there was nobody to bid against. They fill the rest for free:</p>
          <div className="pick-grid">
            {free.map(({ team, p }) => (
              <motion.div key={p.id} className="pick-tile" initial={{ rotateY: 180, opacity: 0 }} animate={{ rotateY: 0, opacity: 1 }} transition={{ type: 'spring', stiffness: 90, damping: 14 }}>
                <PlayerCard p={p} tilt={false} /><span className="tag">{teams[team].name}</span>
              </motion.div>
            ))}
          </div>
          <HostOnly><div><button className="btn primary lg" onClick={() => openLot(teams, budgets, nom)}>Continue <ArrowRight weight="bold" /></button></div></HostOnly>
        </div>
        {side}
      </div>
    )

  const mystery = (p: Player, big = true) => (
    <motion.div key={`m-${p.id}`} className="pcard mystery" initial={{ rotateY: -90 }} animate={{ rotateY: 0, scale: big ? 1.3 : 1 }} transition={{ type: 'spring', stiffness: 80, damping: 13 }}>
      <Question size={big ? 72 : 52} weight="bold" />
      <span className="nm">Mystery {p.positions[0]}</span>
    </motion.div>
  )

  if (phase === 'nominate') {
    if (nom === null || !choices.length) return null
    return (
      <div className="split">
        <Turn seat={nom}>
          <div className="stack">
            <span className="dim">Lot {lots + 1}</span>
            <h2 className="to-act">{teams[nom].name}, put a player up for auction</h2>
            <p className="dim" style={{ maxWidth: '58ch' }}>
              Pick one. You open the bidding at <b className="accent">{money(AUCTION.minBid)}</b>, then everyone else gets a turn to raise or pass.
              {blind && ' Blind auction: you only see each player\'s position until he is sold.'}
            </p>
            <div className="pick-grid nominate-grid">
              {choices.map((p) => {
                const slot = bestSlot(teams[nom], p)
                const pos = slotsOf(teams[nom])[slot].pos
                return (
                  <button key={p.id} className="pick-tile nominate-tile" onClick={() => nominate(p)}>
                    {blind ? mystery(p, false) : <PlayerCard p={p} tilt={false} />}
                    <span className="tag">{blind ? `Plays ${p.positions.join('/')}` : `Your ${pos}: ${effectiveOvr(p, pos)}`}</span>
                    <span className="btn primary sm"><Gavel weight="fill" /> Nominate</span>
                  </button>
                )
              })}
            </div>
          </div>
        </Turn>
        {side}
      </div>
    )
  }

  if (!lot) return null
  const card = !blind || phase === 'sold' ? (
    <motion.div key={`face-${lot.id}`} initial={{ rotateY: 180, scale: 0.8 }} animate={{ rotateY: 0, scale: 1.3 }} transition={{ type: 'spring', stiffness: 80, damping: 13 }} style={{ transformPerspective: 1000 }}>
      <PlayerCard p={lot} />
    </motion.div>
  ) : mystery(lot)

  if (phase === 'bidding') {
    const max = cap(teams, budgets, turn)
    const slot = bestSlot(teams[turn], lot)
    const pos = slotsOf(teams[turn])[slot].pos
    const left = active.filter((i) => i !== leader).length
    return (
      <div className="split">
        <Turn seat={turn}>
          <div className="chaos-stage bid-stage" style={{ minHeight: 0 }}>
            <span className="dim">Lot {lots}{blind ? ' · Blind auction' : ''} · put up by {teams[nom ?? 0].name}</span>
            <div style={{ margin: '50px 0 40px' }}>{card}</div>
            <div className="price">
              <span className="dim">Top bid</span>
              <motion.b key={price} className="num" initial={{ scale: 1.4, color: '#d2ef5b' }} animate={{ scale: 1, color: '#e9eee4' }}>{money(price)}</motion.b>
              <span className="ab-chip lead"><Crown weight="fill" /> {teams[leader!].name}</span>
            </div>
            <h2 className="to-act">{teams[turn].name}, your turn</h2>
            <p className="dim small">
              {blind ? 'Mystery player' : lot.name} would play {pos} for you{blind ? "" : `, rated ${effectiveOvr(lot, pos)}`}. You can bid up to <b className="accent num">{money(max)}</b>.
            </p>
            <div className="row" style={{ justifyContent: 'center' }}>
              {RAISES.map((r) => {
                const to = Math.round((price + r) * 10) / 10
                return <button key={r} className="btn primary" disabled={to > max} onClick={() => raise(to)}>Bid {money(to)}</button>
              })}
              {max > price + 5 && <button className="btn glass" onClick={() => raise(max)}>Max {money(max)}</button>}
            </div>
            <button className="btn ghost" onClick={pass}><HandPalm weight="bold" /> Pass on this player</button>
            <p className="small dim">
              Passing takes you out of this player only. {left <= 1 ? `If you pass, ${teams[leader!].name} wins him for ${money(price)}.` : `${left} teams can still bid.`}
            </p>
          </div>
        </Turn>
        {side}
      </div>
    )
  }

  // sold
  const w = sale?.winner ?? 0
  return (
    <div className="split">
      <div className="chaos-stage" style={{ minHeight: 0 }}>
        <div style={{ position: 'relative', margin: '60px 0' }}>
          {card}
          <motion.div className="stamp sold" initial={{ scale: 3, opacity: 0, rotate: -20 }} animate={{ scale: 1, opacity: 1, rotate: -12 }} transition={{ delay: blind ? 0.9 : 0.3, type: 'spring', stiffness: 260, damping: 14 }}>
            Sold {money(sale?.price ?? 0)}
          </motion.div>
        </div>
        {sale && (
          <p className="dim">
            <b style={{ color: 'var(--chalk)' }}>{teams[w].name}</b> {blind ? 'won the mystery player: ' : 'wins '}
            <b style={{ color: 'var(--chalk)' }}>{lot.name}</b> ({lot.ovr}) for {money(sale.price)}. He goes in at {slotsOf(teams[w])[sale.slot].pos}, rated {effectiveOvr(lot, slotsOf(teams[w])[sale.slot].pos)}.
          </p>
        )}
        <HostOnly><button className="btn primary lg" onClick={afterSale}>Next player <ArrowRight weight="bold" /></button></HostOnly>
      </div>
      {side}
    </div>
  )
}
