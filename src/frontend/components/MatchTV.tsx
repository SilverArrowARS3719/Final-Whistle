import { surname } from '../../game/data/players'
import { AnimatePresence, motion, useReducedMotionConfig } from 'motion/react'
import { useEffect, useMemo, useRef } from 'react'
import { lineOf } from '../../game/engine/position'
import type { MatchEvent, MatchResult } from '../../game/engine/sim'

// Broadcast-style view of the precomputed match. It illustrates the sim; it does not drive it.
// Each minute gets a plan (where the ball goes, who has it, any shot or set piece). Every frame, each player
// gets a target from his formation spot, the ball and the phase of play, and runs towards it at a human pace,
// so the team shifts with the ball, drifts out of shape and comes back.

type Props = { result: MatchResult; step: number; score: [number, number]; stepMs: number }
type V = [number, number] // x 0..1 left→right (side 0 attacks right), y 0..1 top→bottom
type Kind = 'kickoff' | 'play' | 'shot' | 'fk' | 'pen' | 'corner' | 'shootout'
type Plan = { kind: Kind; att: 0 | 1 | -1; from: V; to: V; ev?: MatchEvent; holder: number; scored?: boolean }

const M = { x: 1 / 105, y: 1 / 68 } // one metre in pitch units
const BOX = 1 - 16.5 * M.x // edge of the penalty area, attacker's frame
const SPOT = 1 - 11 * M.x
const noise = (n: number) => {
  const x = Math.sin(n * 12.9898) * 43758.5453
  return x - Math.floor(x) - 0.5
}
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x))
const lerp = (a: V, b: V, k: number): V => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k]
const ease = (k: number) => (k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2)
// team frame (u forward towards the goal the side attacks, v across) <-> pitch
const toPitch = (side: 0 | 1, [u, v]: V): V => (side === 0 ? [u, v] : [1 - u, 1 - v])
const toTeam = toPitch // the flip is its own inverse

function planMatch(r: MatchResult): Plan[] {
  const plans: Plan[] = []
  let ball: V = [0.5, 0.5]
  let prevAtt: 0 | 1 | -1 = -1
  let kickoff = true
  let corner: 0 | 1 | -1 = -1 // the side that won a corner on the last shot
  for (let s = 0; s < r.labels.length; s++) {
    const evs = r.events.filter((e) => e.step === s)
    if (r.labels[s] === 'PENS') {
      const ev = evs.find((e) => e.type === 'pen')
      plans.push({ kind: 'shootout', att: ev ? (ev.side as 0 | 1) : -1, from: [SPOT, 0.5], to: ev?.scored ? [1.008, 0.5 + noise(s) * 0.08] : [0.99, 0.5 + (noise(s) > 0 ? 0.04 : -0.04)], ev, holder: -1, scored: ev?.scored })
      continue
    }
    const att: 0 | 1 | -1 = s === 0 ? -1 : r.possA[s] - r.possA[s - 1] ? 0 : 1
    const ev = evs.find((e) => e.type === 'goal' || e.type === 'shot')
    const from: V = kickoff ? [0.5, 0.5] : ball
    if (ev) {
      const a = ev.side as 0 | 1
      const n = noise(s * 3 + 1)
      const spot: V = ev.setPiece === 'pen' ? [SPOT, 0.5]
        : ev.setPiece === 'fk' ? [1 - (19 + Math.abs(n) * 14) * M.x, 0.5 + (n > 0 ? 1 : -1) * (0.06 + Math.abs(noise(s)) * 0.2)]
        : [1 - (ev.big ? 0.05 + Math.abs(n) * 0.06 : 0.1 + Math.abs(n) * 0.12), 0.5 + n * (ev.big ? 0.2 : 0.4)]
      const scored = ev.type === 'goal'
      const side = noise(s * 7) > 0 ? 1 : -1
      const end: V = scored ? [1.008, 0.5 + side * 0.035]
        : ev.woodwork ? [1, 0.5 + side * 0.054]
        : ev.onTarget ? [0.985, 0.5 + side * 0.03]
        : ev.text.includes('blocked') || ev.text.includes('wall') ? lerp(spot, [1, 0.5], 0.35)
        : [1.01, 0.5 + side * (0.08 + Math.abs(n) * 0.06)]
      const kind: Kind = ev.setPiece ?? 'shot'
      plans.push({ kind, att: a, from: kind === 'shot' ? lerp(from, toPitch(a, spot), 0.6) : toPitch(a, spot), to: toPitch(a, end), ev, holder: -1, scored })
      ball = scored ? [0.5, 0.5]
        : ev.corner ? toPitch(a, [0.995, end[1] > 0.5 ? 0.99 : 0.01])
        : ev.onTarget ? toPitch(a, [0.97, 0.5])
        : toPitch(a, [1 - 5.5 * M.x, 0.5 + side * 0.08])
      kickoff = scored
      prevAtt = scored ? (1 - a) as 0 | 1 : a
      corner = !scored && ev.corner ? a : -1
      continue
    }
    if (corner !== -1) {
      // swung into the box from the flag
      const to = toPitch(corner, [0.9 + noise(s) * 0.04, 0.5 + noise(s * 3) * 0.16])
      plans.push({ kind: 'corner', att: corner, from: ball, to, holder: -1 })
      ball = to
      prevAtt = corner
      corner = -1
      continue
    }
    if (att === -1) {
      plans.push({ kind: 'kickoff', att, from: [0.5, 0.5], to: [0.5, 0.5], holder: -1 })
      continue
    }
    // open play, in the attacker's frame
    let [u, v] = toTeam(att, from)
    if (att !== prevAtt && !kickoff) {
      u += 0.03 + noise(s * 5) * 0.06 // won it back: a short carry
    } else if (u > 0.8 && noise(s * 11) > -0.1) {
      u -= 0.12 + Math.abs(noise(s)) * 0.1 // nothing on: recycle it backwards…
      v = 1 - v + noise(s * 13) * 0.2 // …and switch the play
    } else {
      u += (0.04 + (noise(s * 5) + 0.5) * 0.13) * (u < 0.3 ? 1.4 : 1)
      v += noise(s * 9) * 0.32
    }
    // the ball spends more time out wide than down the middle
    if (Math.abs(v - 0.5) < 0.12 && noise(s * 17) > 0.1) v += (v < 0.5 ? -1 : 1) * 0.15
    const to = toPitch(att, [clamp(u, 0.08, 0.86), clamp(v, 0.07, 0.93)])
    plans.push({ kind: kickoff ? 'kickoff' : 'play', att, from, to, holder: -1 })
    ball = to
    prevAtt = att
    kickoff = false
  }
  return plans
}

export default function MatchTV({ result, step, score, stepMs }: Props) {
  const reduce = useReducedMotionConfig()
  const plans = useMemo(() => planMatch(result), [result])
  const label = result.labels[step]
  const caption = [...result.events].reverse().find((e) => e.step <= step && e.step > step - 9 && (e.type !== 'shot' || e.big || e.woodwork) && e.type !== 'info' && e.type !== 'foul' && e.type !== 'offside')
  const lines = result.snapshots[step]
  const live = (side: 0 | 1) => lines[side].slice(0, result.shapes[side].length)
  const plan = plans[step]

  // Where a player wants to be, in his own team's frame, for this phase of play.
  const home = (side: 0 | 1, i: number, ball: V, inPoss: boolean, t: number): V => {
    const slot = result.shapes[side][i]
    const tac = result.tactics[side]
    const line = lineOf(slot.pos)
    const [bu, bv] = toTeam(side, ball)
    const d = (100 - slot.y) / 100
    const sv = slot.x / 100
    if (line === 'GK') return [0.025 + clamp((bu - 0.25) * 0.1, 0, 0.07), 0.5 + (bv - 0.5) * 0.22]
    let u = inPoss ? 0.1 + d * 0.6 + (bu - 0.45) * 0.5 : 0.07 + d * 0.48 + (bu - 0.5) * 0.42
    const width = inPoss ? 0.88 + (tac.width - 5) * 0.04 : 0.62 + (tac.width - 5) * 0.02
    let v = 0.5 + (sv - 0.5) * width + (bv - 0.5) * (inPoss ? 0.2 : 0.32)
    if (line === 'DEF') u += (tac.line - 5) * 0.012
    if (inPoss && line === 'ATT' && bu > 0.55) { u += 0.06; v = 0.5 + (v - 0.5) * 0.8 } // runs into the box
    if (inPoss && line === 'DEF' && Math.abs(sv - 0.5) > 0.25 && (sv - 0.5) * (bv - 0.5) > 0) u += 0.1 // full-back overlaps
    // everyone drifts a little, each at his own rhythm
    const ph = side * 31 + i * 7
    u += 0.028 * Math.sin(t * 0.43 + ph) + 0.016 * Math.sin(t * 1.07 + ph * 1.3)
    v += 0.035 * Math.sin(t * 0.37 + ph * 0.7) + 0.018 * Math.sin(t * 0.95 + ph * 2.1)
    return [clamp(u, 0.03, 0.95), clamp(v, 0.04, 0.96)]
  }

  // Ball and every player's target at a moment (step + fraction), in pitch coordinates.
  const frame = (f: number) => {
    const t = step + f
    const p = plan
    const isSet = p.kind === 'fk' || p.kind === 'pen' || p.kind === 'corner' || p.kind === 'shootout'
    const kickAt = isSet ? 0.5 : p.kind === 'shot' ? 0.35 : 0
    const flight = clamp((f - kickAt) / (isSet || p.kind === 'shot' ? 0.22 : 0.9), 0, 1)
    const ball: V = p.kind === 'kickoff' && step === 0 ? [0.5, 0.5] : isSet && f < kickAt ? p.from : lerp(p.from, p.to, isSet || p.kind === 'shot' ? 1 - (1 - flight) ** 2 : ease(flight))
    const lift = p.kind === 'fk' || p.kind === 'corner' ? Math.sin(Math.PI * flight) * 0.7 : p.kind === 'shot' ? Math.sin(Math.PI * flight) * 0.25 : 0
    const targets: (V | null)[][] = [[], []]
    const a = p.att
    let holder: [0 | 1, number] | null = null

    for (const side of [0, 1] as const) {
      const xi = live(side)
      const inPoss = a === side
      xi.forEach((l, i) => {
        if (l.off) return void (targets[side][i] = null)
        targets[side][i] = toPitch(side, home(side, i, ball, inPoss, t))
      })
    }
    const outfield = (side: 0 | 1) => live(side).map((l, i) => [l, i] as const).filter(([l, i]) => !l.off && lineOf(result.shapes[side][i].pos) !== 'GK').map(([, i]) => i)
    const keeper = (side: 0 | 1) => live(side).findIndex((l, i) => !l.off && lineOf(result.shapes[side][i].pos) === 'GK')
    const nearest = (side: 0 | 1, at: V, list = outfield(side)) => [...list].sort((x, y) => dist(targets[side][x]!, at) - dist(targets[side][y]!, at))
    const named = (side: 0 | 1, name?: string) => {
      const k = live(side).findIndex((l) => !l.off && l.name === name)
      return k >= 0 ? k : nearest(side, ball)[0] ?? -1
    }

    if (p.kind === 'shootout') {
      // everyone else waits in the centre circle; the other keeper stands by the edge of the box
      for (const side of [0, 1] as const) {
        const list = outfield(side)
        list.forEach((i, k) => (targets[side][i] = [0.5 + (side ? 0.025 : -0.025), 0.5 + (k - (list.length - 1) / 2) * 0.035]))
        const gk = keeper(side)
        if (gk >= 0) targets[side][gk] = [BOX + 0.01, 0.12 + side * 0.04]
      }
      if (a !== -1) {
        const taker = named(a, p.ev?.player)
        const gk = keeper((1 - a) as 0 | 1)
        if (taker >= 0) { targets[a][taker] = f < kickAt ? [SPOT - 0.035, 0.52] : [SPOT + 0.01, 0.5]; holder = [a, taker] }
        if (gk >= 0) targets[1 - a][gk] = [0.993, f < kickAt ? 0.5 : 0.5 + (p.scored ? -1 : 1) * Math.sign(p.to[1] - 0.5 || 1) * 0.05]
      }
    } else if (a !== -1 && (p.kind === 'pen' || p.kind === 'fk' || p.kind === 'corner')) {
      const d = (1 - a) as 0 | 1
      const spot = toTeam(a, p.from)
      const taker = p.kind === 'corner' ? nearest(a, p.from)[0] ?? -1 : named(a, p.ev?.player)
      const gk = keeper(d)
      // attacker's frame helpers
      const setA = (i: number, at: V) => (targets[a][i] = toPitch(a, at))
      const setD = (i: number, at: V) => (targets[d][i] = toPitch(a, at))
      const wall: number[] = []
      if (p.kind === 'pen') {
        // nobody in the box or the D except the taker and the keeper: everyone near the box lines up along its edge, spread across, clear of the D
        const near = ([0, 1] as const).flatMap((side) => outfield(side).filter((i) => i !== taker || side !== a).map((i) => [side, i, toTeam(a, targets[side][i]!)] as const))
          .filter(([, , [u]]) => u > BOX - 0.1).sort((x, y) => x[2][1] - y[2][1])
        near.forEach(([side, i], k) => {
          const v = 0.24 + (k / Math.max(1, near.length - 1)) * 0.52
          const u = Math.abs(v - 0.5) < 0.14 ? BOX - 0.06 - (k % 2) * 0.02 : BOX - 0.015 - (k % 2) * 0.025
          targets[side][i] = toPitch(a, [u, v])
        })
        if (gk >= 0) setD(gk, [0.996, f < kickAt + 0.04 ? 0.5 : 0.5 + (p.scored ? -1 : 1) * Math.sign(toTeam(a, p.to)[1] - 0.5 || 1) * 0.05])
      } else if (p.kind === 'fk') {
        // a wall 9.15 m away on the line to goal, the keeper covering the other side, runners and markers in the box
        const dx = (1 - spot[0]) / M.x, dy = (0.5 - spot[1]) / M.y
        const len = Math.hypot(dx, dy)
        const ux = dx / len, uy = dy / len
        const c: V = [spot[0] + ux * 9.15 * M.x, spot[1] + uy * 9.15 * M.y]
        const def = outfield(d)
        wall.push(...nearest(d, c, def).slice(0, Math.min(4, Math.max(1, def.length - 2))))
        wall.forEach((i, k) => {
          const off = (k - (wall.length - 1) / 2) * 1.9
          setD(i, [c[0] - uy * off * M.x, c[1] + ux * off * M.y])
        })
        if (gk >= 0) setD(gk, [0.99, 0.5 + (spot[1] > 0.5 ? -1 : 1) * 0.022])
      }
      if (p.kind !== 'pen') {
        // runners in the box, each with a marker; centre-backs go up too
        const runners = outfield(a).filter((i) => i !== taker && (lineOf(result.shapes[a][i].pos) !== 'DEF' || result.shapes[a][i].pos === 'CB')).slice(0, 5)
        const markers = outfield(d).filter((i) => !wall.includes(i))
        runners.forEach((i, k) => {
          const at: V = [0.88 + (k % 2) * 0.03, 0.34 + (k / Math.max(1, runners.length - 1)) * 0.32]
          setA(i, at)
          if (markers[k] !== undefined) setD(markers[k], [at[0] + 0.012, at[1] + 0.012])
        })
      }
      if (taker >= 0) {
        const back = p.kind === 'corner' ? [spot[0] - 0.015, spot[1] + (spot[1] > 0.5 ? 0.02 : -0.02)] as V : [spot[0] - 0.03, spot[1] + (p.kind === 'fk' ? (spot[1] > 0.5 ? 0.03 : -0.03) : 0)] as V
        setA(taker, f < kickAt ? back : p.kind === 'corner' ? back : [spot[0] + 0.01, spot[1]])
        holder = [a, taker]
      }
    } else if (a !== -1) {
      const d = (1 - a) as 0 | 1
      const chaser = p.kind === 'shot' ? named(a, p.ev?.player) : nearest(a, p.to)[0]
      if (chaser !== undefined && chaser >= 0) {
        // the man on the ball runs with it; once he has shot he follows it in
        targets[a][chaser] = lerp(ball, toTeamOffset(a, ball, -0.012), 0.5)
        holder = [a, chaser]
        if (p.kind === 'shot' && p.scored && f > 0.7) targets[a][chaser] = toPitch(a, [0.96, toTeam(a, p.to)[1] > 0.5 ? 0.9 : 0.1]) // off to celebrate
      }
      // the nearest defender presses, the next one covers
      const [press, cover] = nearest(d, ball)
      if (press !== undefined) targets[d][press] = toTeamOffset(d, ball, -0.02)
      if (cover !== undefined) targets[d][cover] = lerp(targets[d][cover]!, toTeamOffset(d, ball, -0.08), 0.5)
    } else if (p.kind === 'kickoff') {
      // both teams in their own half, two players over the ball
      for (const side of [0, 1] as const) live(side).forEach((_, i) => {
        const tg = targets[side][i]
        if (!tg) return
        const [u, v] = toTeam(side, tg)
        targets[side][i] = toPitch(side, [Math.min(u, 0.47), v])
      })
      const ko = (plans[step + 1]?.att ?? 0) === -1 ? 0 : (plans[step + 1]?.att as 0 | 1)
      nearest(ko, [0.5, 0.5]).slice(0, 2).forEach((i, k) => (targets[ko][i] = [0.5 + (ko ? 0.008 : -0.008), 0.5 + (k ? 0.03 : -0.03)]))
    }
    return { ball, lift, targets, holder }
  }

  // ---- animation: players run towards their targets every frame ----
  const dots = useRef(new Map<string, HTMLDivElement>())
  const ballEl = useRef<HTMLDivElement>(null)
  const pos = useRef(new Map<string, V>())
  const stepStart = useRef(0)
  const frameRef = useRef(frame)
  const stepMsRef = useRef(stepMs)
  useEffect(() => { frameRef.current = frame; stepMsRef.current = stepMs })
  useEffect(() => { stepStart.current = performance.now() }, [step])

  useEffect(() => {
    let raf = 0
    let last = performance.now()
    const tick = (nowMs: number) => {
      const dt = Math.min(0.1, (nowMs - last) / 1000)
      last = nowMs
      const f = clamp((nowMs - stepStart.current) / Math.max(1, stepMsRef.current), 0, 1)
      const { ball, lift, targets } = frameRef.current(f)
      for (const side of [0, 1] as const) targets[side].forEach((tg, i) => {
        const key = `${side}-${i}`
        const el = dots.current.get(key)
        if (!el || !tg) return
        const cur = pos.current.get(key) ?? tg
        // run towards the target: quick to react, but with a top speed, so nobody teleports
        let dx = (tg[0] - cur[0]) * (reduce ? 1 : 1 - Math.exp(-dt * 5))
        let dy = (tg[1] - cur[1]) * (reduce ? 1 : 1 - Math.exp(-dt * 5))
        const max = reduce ? Infinity : 0.55 * dt
        const sp = Math.hypot(dx, dy * 0.65)
        if (sp > max) { dx *= max / sp; dy *= max / sp }
        const next: V = [cur[0] + dx, cur[1] + dy]
        pos.current.set(key, next)
        el.style.transform = `translate(calc(${next[0] * 100}cqw - 50%), calc(${next[1] * 100}cqh - 50%))`
      })
      if (ballEl.current) ballEl.current.style.transform = `translate(calc(${ball[0] * 100}cqw - 50%), calc(${(ball[1] - lift * 0.04) * 100}cqh - 50%)) scale(${1 + lift * 0.7})`
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [reduce])

  const { holder } = frame(0.6)
  const setLabel = plan.kind === 'pen' ? 'Penalty' : plan.kind === 'fk' ? 'Free kick' : plan.kind === 'corner' ? 'Corner' : null
  const [na, nb] = result.names
  return (
    <div className="tv">
      <div className="tv-bug">
        <span className="tv-team a">{na}</span>
        <span className="num tv-score">{score[0]}-{score[1]}</span>
        <span className="tv-team b">{nb}</span>
        <span className="num tv-clock">{label}</span>
      </div>
      {setLabel && <div className="tv-setpiece">{setLabel}</div>}
      <div className="tv-cam">
        <div className="tv-pitch">
          <svg className="tv-lines" viewBox="0 0 105 68" preserveAspectRatio="none" aria-hidden>
            <rect x="0.5" y="0.5" width="104" height="67" />
            <line x1="52.5" y1="0.5" x2="52.5" y2="67.5" />
            <circle cx="52.5" cy="34" r="9.15" />
            <rect x="0.5" y="13.85" width="16.5" height="40.3" />
            <rect x="88" y="13.85" width="16.5" height="40.3" />
            <rect x="0.5" y="24.85" width="5.5" height="18.3" />
            <rect x="99" y="24.85" width="5.5" height="18.3" />
            <path d="M 17 26.7 A 9.15 9.15 0 0 1 17 41.3" />
            <path d="M 88 26.7 A 9.15 9.15 0 0 0 88 41.3" />
            <circle cx="11" cy="34" r="0.3" className="spot" />
            <circle cx="94" cy="34" r="0.3" className="spot" />
            <rect x="-1.5" y="30.34" width="2" height="7.32" className="goal" />
            <rect x="104.5" y="30.34" width="2" height="7.32" className="goal" />
          </svg>
          {([0, 1] as const).map((side) =>
            live(side).map((l, i) => {
              if (l.off) return null
              const key = `${side}-${i}`
              const has = holder && holder[0] === side && holder[1] === i
              return (
                <div key={key} ref={(el) => { if (el) dots.current.set(key, el); else dots.current.delete(key) }} className={`tv-dot s${side} ${lineOf(result.shapes[side][i].pos) === 'GK' ? 'gk' : ''}`}>
                  {has && <span className="tv-tag">{surname(l.name)}</span>}
                </div>
              )
            }),
          )}
          <div ref={ballEl} className="tv-ball" />
        </div>
      </div>
      <AnimatePresence>
        {caption && (
          <motion.div
            key={`${caption.step}-${caption.text}`}
            className={`tv-caption ${caption.type}`}
            initial={{ y: 30, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 30, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 300, damping: 28 }}
          >
            <span className="num">{caption.clock}</span> {caption.text}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

const dist = (a: V, b: V) => Math.hypot(a[0] - b[0], (a[1] - b[1]) * 0.65)
// a point a little towards a side's own goal from `at` (goal-side of the ball)
const toTeamOffset = (side: 0 | 1, at: V, du: number): V => {
  const [u, v] = toTeam(side, at)
  return toPitch(side, [u + du, v])
}
