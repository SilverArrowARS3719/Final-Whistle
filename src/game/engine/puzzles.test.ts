import { describe, expect, it } from 'vitest'
import schema from '../../backend/schema.sql?raw'
import { PLAYERS } from '../data/players'
import { addDays } from './daily'
import { answersFor, clues, findPlayers, gridFilled, gridFor, groupsFor, groupsPoints, groupsState, groupTiles, KIND_CYCLE, kindFor, legendFor, legendPoints, localView, shareView } from './puzzles'

const DAYS = Array.from({ length: 3 * 365 }, (_, i) => addDays('2026-11-12', i))

describe('daily puzzles', () => {
  it('plays each game three times every 12 days, never the same game two days running', () => {
    const kinds = DAYS.map(kindFor)
    kinds.forEach((k, i) => i > 0 && expect(k).not.toBe(kinds[i - 1]))
    for (const k of ['draft', 'legend', 'grid', 'groups']) expect(kinds.slice(0, 12).filter((x) => x === k)).toHaveLength(3)
  })

  it('the server picks the same game for each day as the app', () => {
    const list = schema.match(/select \(array\[([^\]]+)\]\)\s*\[1 \+ \(\(\(\(p_day - date '2026-11-12'\)/)
    expect(list?.[1].split(',').map((x: string) => x.trim().replace(/'/g, ''))).toEqual(KIND_CYCLE)
  })

  it('is the same for everyone on the same day', () => {
    expect(gridFor('2026-12-01')).toEqual(gridFor('2026-12-01'))
    expect(groupsFor('2026-12-01')).toEqual(groupsFor('2026-12-01'))
    expect(legendFor('2026-12-01').id).toBe(legendFor('2026-12-01').id)
  })

  it('every grid square has at least two answers, every day for three years', () => {
    for (const d of DAYS) {
      const g = gridFor(d)
      for (let c = 0; c < 9; c++) expect(answersFor(g, c).length, `${d} square ${c}`).toBeGreaterThanOrEqual(2)
    }
  })

  it('four groups of four with exactly one answer, every day for three years', () => {
    for (const d of DAYS) {
      const g = groupsFor(d)
      expect(g.map((x) => x.ids.length), d).toEqual([4, 4, 4, 4])
      expect(new Set(g.flatMap((x) => x.ids)).size).toBe(16)
    }
  })

  it('scores Mystery Legend by how soon you got it', () => {
    const a = legendFor('2026-12-01')
    const other = PLAYERS.find((p) => p.id !== a.id)!
    expect(legendPoints([a.id], a)).toBe(9)
    expect(legendPoints([other.id, a.id], a)).toBe(8)
    expect(legendPoints([other.id], a)).toBe(0)
    expect(clues(a, a).every((c) => c.hint === 'yes')).toBe(true)
  })

  it('a grid square takes one right player, used once', () => {
    const g = gridFor('2026-12-01')
    const [p, q] = answersFor(g, 0)
    const cells = gridFilled(g, [[0, p.id], [1, p.id], [0, q.id]])
    expect(cells[0]).toBe(p) // the second guess for square 0 doesn't replace it
    expect(cells[1]).toBe(null) // the same player can't fill two squares
  })

  it('scores Four Fours: two a group, one more with no mistakes', () => {
    const g = groupsFor('2026-12-01')
    const wrong = [g[0].ids[0], g[1].ids[0], g[2].ids[0], g[3].ids[0]]
    expect(groupsState(g, g.map((x) => x.ids))).toEqual({ found: [0, 1, 2, 3], mistakes: 0, over: true })
    expect(groupsState(g, [wrong, wrong, wrong, wrong]).over).toBe(true)
    expect([groupsPoints(4, 0), groupsPoints(4, 2), groupsPoints(2, 4)]).toEqual([9, 8, 4])
    expect(new Set(groupTiles('2026-12-01', g)).size).toBe(16)
  })

  it('keeps the answer hidden until the puzzle is over, then scores it', () => {
    const a = legendFor('2026-12-01')
    const other = PLAYERS.find((p) => p.id !== a.id && p.nation !== a.nation)!
    const playing = localView('legend', '2026-12-01', [[other.id]])
    expect(playing.over).toBe(false)
    expect(JSON.stringify(playing)).not.toContain(a.name)
    expect('answer' in playing).toBe(false)
    const done = localView('legend', '2026-12-01', [[other.id], [a.id]])
    expect(done).toMatchObject({ over: true, points: 8, answer: a.id, summary: 'Got it in 2 of 8' })
    const g = groupsFor('2026-12-01')
    expect('groups' in localView('groups', '2026-12-01', [g[0].ids])).toBe(false)
    expect(localView('groups', '2026-12-01', g.map((x) => x.ids))).toMatchObject({ over: true, points: 9, mistakes: 0 })
  })

  it('shares the result without giving the answers away', () => {
    const a = legendFor('2026-12-01')
    const text = shareView(localView('legend', '2026-12-01', [[a.id]]), 3)
    expect(text).toContain('Mystery Legend · 9/9')
    expect(text).toContain('🔥 3-day streak')
    expect(text).not.toContain(a.name)
  })

  it('finds players by any part of their name, accents ignored', () => {
    const p = PLAYERS.find((x) => /é/.test(x.name))!
    expect(findPlayers(p.name.replace(/é/g, 'e').toUpperCase(), new Set())).toContain(p)
    expect(findPlayers('   ', new Set())).toEqual([])
  })
})
