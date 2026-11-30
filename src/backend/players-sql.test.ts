import { describe, expect, it } from 'vitest'
import current from './players.sql?raw'
import { PLAYERS } from '../game/data/players'
import { ERAS, LINE } from '../game/engine/puzzles'

// players.sql gives the server the same player list the game has, so the Daily can be checked there.
// It is made from src/game/data; after changing players, rewrite it with UPDATE_PLAYERS_SQL=1 npx vitest run players-sql
// and run it again in the Supabase SQL editor.
const q = (s: string) => `'${s.replace(/'/g, "''")}'`
const arr = (a: string[]) => `array[${a.map(q).join(', ')}]::text[]`

function playersSql() {
  const rows = PLAYERS.map((p) => `  (${[p.id, q(p.name), p.ovr, q(p.positions[0]), LINE[p.positions[0]], q(p.nation), arr(p.clubs), arr(p.leagues), q(p.era), ERAS.indexOf(p.era), p.wc].join(', ')})`)
  return [
    '-- The game\'s player list for the Daily on the server. Made from src/game/data by src/backend/players-sql.test.ts:',
    '-- don\'t edit by hand. Run it in Supabase > SQL Editor after schema.sql (and again whenever the players change).',
    'insert into public.players (id, name, ovr, pos, line, nation, clubs, leagues, era, era_i, wc) values',
    rows.join(',\n'),
    'on conflict (id) do update set name = excluded.name, ovr = excluded.ovr, pos = excluded.pos, line = excluded.line, nation = excluded.nation,',
    '  clubs = excluded.clubs, leagues = excluded.leagues, era = excluded.era, era_i = excluded.era_i, wc = excluded.wc;',
    `delete from public.players where id > ${PLAYERS.length - 1};`,
    '',
  ].join('\n')
}

describe('players.sql', () => {
  it('matches the game\'s player list', async () => {
    expect(PLAYERS.every((p) => ERAS.includes(p.era))).toBe(true)
    if (import.meta.env.UPDATE_PLAYERS_SQL) {
      const fs = await import(/* @vite-ignore */ ['node', 'fs'].join(':')) // tests run in Node; kept out of the app's types
      fs.writeFileSync(new URL('./players.sql', import.meta.url), playersSql())
      return
    }
    expect(current).toBe(playersSql())
  })
})
