// The Daily changes game every day, like a chess.com daily puzzle: one puzzle, the same for everyone, one go.
// Each puzzle scores out of 9 so the streak works the same whichever game it is. Signed in, the puzzle comes from
// the server (schema.sql, daily_today / daily_play), which keeps the answers and checks every guess. The makers
// below are for playing without an account: same games, but not the shared puzzle, and not on the table.
import { PLAYERS, type Player, type Pos } from '../data/players'
import { dailyNumber, hashString } from './daily'
import { makeRng, pick, shuffle } from './rng'

export type Kind = 'draft' | 'legend' | 'grid' | 'groups'
export const KINDS: Record<Kind, { name: string; blurb: string }> = {
  draft: { name: 'Daily Draft', blurb: '11 picks, 3 matches' },
  legend: { name: 'Mystery Legend', blurb: 'Guess the player in 8 tries' },
  grid: { name: 'The Grid', blurb: 'Fill 9 squares with the right players' },
  groups: { name: 'Four Fours', blurb: 'Sort 16 players into 4 groups' },
}
// A 12-day pattern: each game three times, never the same game two days running. The server has the same list
// (private.daily_kind in schema.sql; a test checks they match), so the app can say what's on before asking.
export const KIND_CYCLE: Kind[] = ['legend', 'grid', 'draft', 'groups', 'grid', 'legend', 'groups', 'draft', 'legend', 'groups', 'grid', 'draft']
export const kindFor = (key: string): Kind => KIND_CYCLE[(((dailyNumber(key) - 1) % 12) + 12) % 12]

// ---------- shared: the questions a puzzle can ask about a player ----------
export type Crit = { label: string; test: (p: Player) => boolean }
export const ERAS = ['30s', '50s', '60s', '70s', '80s', '90s', '00s', '10s', '20s']
const tally = (list: string[]) => list.reduce<Record<string, number>>((m, x) => ((m[x] = (m[x] ?? 0) + 1), m), {})
const often = (counts: Record<string, number>, min: number) => Object.keys(counts).filter((k) => counts[k] >= min).sort()
const CLUB_COUNT = tally(PLAYERS.flatMap((p) => p.clubs))
const NATION_COUNT = tally(PLAYERS.map((p) => p.nation))
const club = (c: string): Crit => ({ label: c, test: (p) => p.clubs.includes(c) })
const nation = (n: string): Crit => ({ label: n, test: (p) => p.nation === n })
const era = (e: string): Crit => ({ label: `Prime in the ${e}`, test: (p) => p.era === e })
const WC: Crit = { label: 'World Cup winner', test: (p) => p.wc }

// ---------- Mystery Legend: guess the player, every guess tells you how close you were ----------
export const LEGEND_TRIES = 8
export function legendFor(key: string): Player {
  return pick(makeRng(hashString(`legend:${key}`)), PLAYERS.filter((p) => p.ovr >= 86))
}
export type Hint = 'yes' | 'close' | 'no'
export type Clue = { label: string; value: string; hint: Hint; arrow?: 'up' | 'down' } // arrow: the answer is higher / later
export const LINE: Record<Pos, number> = { GK: 0, CB: 1, LB: 1, RB: 1, LWB: 1, RWB: 1, CDM: 2, CM: 2, LM: 2, RM: 2, CAM: 2, LW: 3, RW: 3, ST: 3 }
const arrow = (d: number) => (d > 0 ? 'up' : d < 0 ? 'down' : undefined)
export function clues(g: Player, a: Player): Clue[] {
  const club = g.clubs.find((c) => a.clubs.includes(c))
  const league = g.leagues.find((l) => a.leagues.includes(l))
  const eraGap = ERAS.indexOf(a.era) - ERAS.indexOf(g.era)
  const ovrGap = a.ovr - g.ovr
  return [
    { label: 'Nation', value: g.nation, hint: g.nation === a.nation ? 'yes' : 'no' },
    { label: 'Position', value: g.positions[0], hint: g.positions[0] === a.positions[0] ? 'yes' : LINE[g.positions[0]] === LINE[a.positions[0]] ? 'close' : 'no' },
    { label: 'Prime', value: g.era, hint: eraGap === 0 ? 'yes' : Math.abs(eraGap) === 1 ? 'close' : 'no', arrow: arrow(eraGap) },
    { label: 'Rating', value: String(g.ovr), hint: ovrGap === 0 ? 'yes' : Math.abs(ovrGap) <= 2 ? 'close' : 'no', arrow: arrow(ovrGap) },
    { label: 'Club', value: club ?? g.clubs[0], hint: club ? 'yes' : 'no' },
    { label: 'League', value: league ?? g.leagues[0] ?? '–', hint: league ? 'yes' : 'no' },
  ]
}
/** First try 9, eighth try 2, not found 0. */
export const legendPoints = (guesses: number[], answer: Player) => { const at = guesses.indexOf(answer.id); return at < 0 ? 0 : 9 - at }

// ---------- The Grid: a player for every square who fits the club on the row and the column ----------
export const GRID_GUESSES = 9
export type Grid = { rows: Crit[]; cols: Crit[] }
const GRID_ROWS = often(CLUB_COUNT, 12).map(club)
const GRID_COLS = [...often(NATION_COUNT, 12).map(nation), WC, { label: 'Rated 90+', test: (p: Player) => p.ovr >= 90 }, { label: 'Prime before 1990', test: (p: Player) => ERAS.indexOf(p.era) <= ERAS.indexOf('80s') }]
export const answersFor = (g: Grid, cell: number) => PLAYERS.filter((p) => g.rows[Math.floor(cell / 3)].test(p) && g.cols[cell % 3].test(p))
export function gridFor(key: string): Grid {
  const rng = makeRng(hashString(`grid:${key}`))
  let g: Grid
  let tries = 0
  do {
    // columns first, then three clubs that have at least two answers under every column
    const cols = shuffle(rng, GRID_COLS).slice(0, 3)
    const rows = shuffle(rng, GRID_ROWS).filter((r) => cols.every((c) => PLAYERS.filter((p) => r.test(p) && c.test(p)).length >= 2))
    g = { rows: rows.slice(0, 3), cols }
  } while (++tries < 500 && g.rows.length < 3) // the tests check years of days never run out
  return g
}
/** moves: [cell, playerId] per guess. Returns the player in each square (null = still empty). */
export function gridFilled(g: Grid, moves: number[][]) {
  const cells: (Player | null)[] = Array(9).fill(null)
  for (const [cell, id] of moves) {
    const p = PLAYERS[id]
    if (!cells[cell] && !cells.includes(p) && answersFor(g, cell).includes(p)) cells[cell] = p
  }
  return cells
}

// ---------- Four Fours: 16 players, four hidden groups of four ----------
export const MISTAKES = 4
export type Group = { label: string; ids: number[] }
const GROUP_CRITS: Crit[] = [
  ...often(CLUB_COUNT, 10).map((c) => ({ label: `Played for ${c}`, test: club(c).test })),
  ...often(NATION_COUNT, 10).map((n) => ({ label: `From ${n}`, test: nation(n).test })),
  ...['70s', '80s', '90s'].map(era),
  { label: 'World Cup winners', test: WC.test },
]
export function groupsFor(key: string): Group[] {
  const rng = makeRng(hashString(`groups:${key}`))
  const known = PLAYERS.filter((p) => p.ovr >= 80)
  let crits: Crit[], only: Player[][]
  let tries = 0
  do {
    crits = shuffle(rng, GROUP_CRITS).slice(0, 4)
    // each player fits their own group and none of the other three, so there is exactly one answer
    only = crits.map((c) => known.filter((p) => c.test(p) && crits.every((o) => o === c || !o.test(p))))
  } while (++tries < 500 && !only.every((l) => l.length >= 4)) // the tests check years of days never run out
  return crits.map((c, i) => ({ label: c.label, ids: shuffle(rng, only[i]).slice(0, 4).map((p) => p.id) }))
}
/** moves: four player ids per guess. */
export function groupsState(groups: Group[], moves: number[][]) {
  const found: number[] = [] // group indexes, in the order they were found
  let mistakes = 0
  for (const m of moves) {
    const hit = groups.findIndex((g) => m.every((id) => g.ids.includes(id)))
    if (hit >= 0) { if (!found.includes(hit)) found.push(hit) } else mistakes++
  }
  return { found, mistakes, over: found.length === 4 || mistakes >= MISTAKES }
}
/** Two a group, one more for a clean sheet. */
export const groupsPoints = (found: number, mistakes: number) => found * 2 + (found === 4 && mistakes === 0 ? 1 : 0)
/** The day's 16 tiles in a fixed shuffled order. */
export const groupTiles = (key: string, groups: Group[]) => shuffle(makeRng(hashString(`tiles:${key}`)), groups.flatMap((g) => g.ids))

// ---------- what the player sees: the same shape the server sends ----------
type Base = { over: boolean; points: number; summary: string; moves: number[][]; number: number }
export type LegendView = Base & { kind: 'legend'; left: number; guesses: { id: number; right: boolean; clues: Clue[] }[]; answer?: number }
export type GridView = Base & { kind: 'grid'; left: number; rows: string[]; cols: string[]; cells: (number | null)[]; examples?: (number | null)[] }
export type GroupsView = Base & { kind: 'groups'; tiles: number[]; found: Group[]; mistakes: number; away: number | null; groups?: Group[] }
export type View = LegendView | GridView | GroupsView
export type Puzzle = View['kind']

/** The puzzle after these moves, worked out on this device (playing without an account). Answers only once it's over. */
export function localView(kind: Puzzle, key: string, moves: number[][]): View {
  const number = dailyNumber(key)
  if (kind === 'legend') {
    const a = legendFor(key)
    const at = moves.findIndex(([id]) => id === a.id) + 1
    const over = at > 0 || moves.length >= LEGEND_TRIES
    return {
      kind, number, moves, over, left: LEGEND_TRIES - moves.length, points: at ? 10 - at : 0,
      guesses: moves.map(([id]) => ({ id, right: id === a.id, clues: clues(PLAYERS[id], a) })),
      summary: at ? `Got it in ${at} of ${LEGEND_TRIES}` : over ? `It was ${a.name}` : '',
      ...(over ? { answer: a.id } : {}),
    }
  }
  if (kind === 'grid') {
    const g = gridFor(key)
    const cells = gridFilled(g, moves).map((p) => p?.id ?? null)
    const filled = cells.filter((c) => c !== null).length
    const over = filled === 9 || moves.length >= GRID_GUESSES
    const example = (c: number) => answersFor(g, c).filter((p) => !cells.includes(p.id)).sort((x, y) => y.ovr - x.ovr || x.id - y.id)[0]?.id ?? null
    return {
      kind, number, moves, over, left: GRID_GUESSES - moves.length, points: filled, cells,
      rows: g.rows.map((r) => r.label), cols: g.cols.map((c) => c.label), summary: `${filled} of 9 squares`,
      ...(over ? { examples: cells.map((c, i) => (c === null ? example(i) : null)) } : {}),
    }
  }
  const groups = groupsFor(key)
  const s = groupsState(groups, moves)
  const last = moves[moves.length - 1]
  return {
    kind, number, moves, over: s.over, tiles: groupTiles(key, groups), found: s.found.map((i) => groups[i]), mistakes: s.mistakes,
    away: last ? Math.max(...groups.map((g) => last.filter((id) => g.ids.includes(id)).length)) : null,
    points: groupsPoints(s.found.length, s.mistakes), summary: `${s.found.length} of 4 groups · ${s.mistakes} mistake${s.mistakes === 1 ? '' : 's'}`,
    ...(s.over ? { groups } : {}),
  }
}

// ---------- sharing: the result without the answers ----------
const GROUP_EMOJI = ['🟩', '🟨', '⬜', '🟦'] // the same colours as the groups on screen
export function shareView(v: View, streak: number) {
  let body: string
  if (v.kind === 'legend') body = v.guesses.map((g) => (g.right ? '🟩' : '⬛')).join('')
  else if (v.kind === 'grid') body = [0, 3, 6].map((r) => v.cells.slice(r, r + 3).map((c) => (c !== null ? '🟩' : '⬛')).join('')).join('\n')
  else {
    const all = v.groups ?? v.found
    body = v.moves.map((m) => m.map((id) => GROUP_EMOJI[all.findIndex((x) => x.ids.includes(id))] ?? '⬛').join('')).join('\n')
  }
  const lines = [`The Final Whistle · Daily #${v.number}`, `${KINDS[v.kind].name} · ${v.points}/9`, body]
  if (streak > 1) lines.push(`🔥 ${streak}-day streak`)
  return lines.join('\n')
}

// ---------- finding a player by name ----------
const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
const NAMES = PLAYERS.map((p) => plain(p.name))
/** Players whose name contains every word typed, accents ignored. */
export function findPlayers(q: string, skip: Set<number>, max = 6) {
  const words = plain(q).split(/\s+/).filter(Boolean)
  if (!words.length) return []
  return PLAYERS.filter((p) => !skip.has(p.id) && words.every((w) => NAMES[p.id].includes(w))).sort((a, b) => b.ovr - a.ovr).slice(0, max)
}
