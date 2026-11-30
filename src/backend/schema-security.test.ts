// Attacks the real database rules (schema.sql) on a local Postgres with made-up players: a stranger,
// a friend, an owner, someone with a stolen password. Every attack must fail; the normal flows must work.
import { describe, expect, it } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import { citext } from '@electric-sql/pglite/contrib/citext'
import schemaSql from './schema.sql?raw'
import playersSql from './players.sql?raw'

async function makeDb() {
  const db = new PGlite({ extensions: { citext } })
  await db.exec(`
    create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    grant usage on schema public to anon, authenticated;
    alter default privileges in schema public grant all on tables to anon, authenticated;
    alter default privileges in schema public grant all on functions to anon, authenticated;
    alter default privileges in schema public grant all on sequences to anon, authenticated;
    create schema auth; grant usage on schema auth to anon, authenticated;
    create table auth.users (id uuid primary key, email text, created_at timestamptz default now(), last_sign_in_at timestamptz);
    create table auth.mfa_factors (id uuid default gen_random_uuid(), user_id uuid references auth.users on delete cascade, status text);
    create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(auth.jwt() ->> 'sub', '')::uuid $$;
    grant execute on all functions in schema auth to anon, authenticated;
    create publication supabase_realtime;
  `)
  await db.exec(schemaSql)
  await db.exec(playersSql)
  return db
}
// run fn as a user (null = visitor); aal 'aal1' or 'aal2'
async function as(db: PGlite, uid: string | null, sql: string, params: unknown[] = [], aal = 'aal1') {
  return db.transaction(async (tx) => {
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [uid ? JSON.stringify({ sub: uid, role: 'authenticated', aal }) : '{}'])
    await tx.exec(`set local role ${uid ? 'authenticated' : 'anon'}`)
    return tx.query<Record<string, any>>(sql, params) // eslint-disable-line @typescript-eslint/no-explicit-any
  })
}
async function newUser(db: PGlite, name: string) {
  const id = crypto.randomUUID()
  await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, name + '@example.test'])
  await as(db, id, `insert into public.profiles (id, username) values ($1, $2)`, [id, name])
  return id
}

describe('database security', () => {
  it('blocks every attack, and friends, invites and leagues still work', async () => {
    const db = await makeDb()
    let pass = 0, fail = 0
    const issues: string[] = []
    // blocked: the attack must error or touch/return nothing
    async function blocked(label: string, uid: string | null, sql: string, params: unknown[] = [], aal?: string) {
      try {
        const r = await as(db, uid, sql, params, aal)
        const leaked = (r.rows?.length ?? 0) > 0 && !(r.rows.length === 1 && Object.values(r.rows[0]).every((v) => v === null || v === false || v === '' || (Array.isArray(v) && !v.length))) || (r.affectedRows ?? 0) > 0
        if (leaked) { fail++; issues.push(label) }
        else pass++
      } catch { pass++ }
    }
    async function works(label: string, uid: string | null, sql: string, params: unknown[] = [], aal?: string) {
      try { const r = await as(db, uid, sql, params, aal); pass++; return r }
      catch (e) { fail++; issues.push(`BROKEN: ${label}: ${(e as Error).message}`) }
    }
    const one = async (uid: string, sql: string, p?: unknown[], aal?: string) => (await as(db, uid, sql, p, aal)).rows[0] as { id: string; code: string }

    const alice = await newUser(db, 'alice_t'), bob = await newUser(db, 'bobby_t'), carol = await newUser(db, 'carol_t')
    const mal = await newUser(db, 'mallory_t'), boss = await newUser(db, 'bossman_t')
    await db.query(`update public.profiles set is_admin = true where id = $1`, [boss])

    await blocked('stranger lists every profile', mal, `select id, username from profiles where id <> $1`, [mal])
    await blocked('read the owner flag', mal, `select is_admin from profiles`)
    await blocked('read emails', mal, `select email from auth.users`)
    await blocked('rename someone else', mal, `update profiles set username = 'pwned_x' where id = $1`, [alice])
    await blocked('make yourself owner', mal, `update profiles set is_admin = true where id = $1`, [mal])
    await blocked('profile for someone else', mal, `insert into profiles (id, username) values ($1, 'evil_x')`, [crypto.randomUUID()])
    await blocked('reserved name', mal, `update profiles set username = 'Admin_Real' where id = $1`, [mal])
    await blocked('look-alike name', mal, `update profiles set username = 'a1ice_t' where id = $1`, [mal])
    await blocked('visitor reads profiles', null, `select * from profiles`)

    await works('alice sends bob a request', alice, `insert into friendships (requester, addressee) values ($1, $2)`, [alice, bob])
    await blocked('carol sees alice and bob\'s request', carol, `select * from friendships`)
    await blocked('alice accepts her own request', alice, `update friendships set status = 'accepted' where addressee = $1`, [bob])
    await blocked('forge a request from alice', mal, `insert into friendships (requester, addressee) values ($1, $2)`, [alice, carol])
    await blocked('insert an accepted friendship', mal, `insert into friendships (requester, addressee, status) values ($1, $2, 'accepted')`, [mal, alice])
    await blocked('mallory accepts alice→bob', mal, `update friendships set status = 'accepted' where requester = $1`, [alice])
    await works('bob sees the request and alice\'s name', bob, `select p.username from friendships f join profiles p on p.id = f.requester where f.addressee = $1`, [bob])
    await works('bob accepts', bob, `update friendships set status = 'accepted' where requester = $1 and addressee = $2`, [alice, bob])
    await works('alice\'s friends leaderboard', alice, `select username from friends_leaderboard()`)
    await blocked('bob rewrites who the request is from', bob, `update friendships set requester = $1 where addressee = $2`, [mal, bob])
    await blocked('mallory deletes their friendship', mal, `delete from friendships where requester = $1`, [alice])
    await blocked('carol reads alice\'s leaderboard circle', carol, `select username from friends_leaderboard() where username <> 'carol_t'`)
    await works('find a player by name start', mal, `select username from find_players('ali')`)
    await blocked('list everyone with a 1-letter search', mal, `select username from find_players('a')`)

    const g = await one(alice, `select id, code from create_game('classic')`)
    await blocked('stranger sees the game', mal, `select * from games`)
    await blocked('stranger writes the game state', mal, `select patch_game($1, '[{"path":["x"],"value":1}]')`, [g.id])
    await blocked('stranger edits the games table', mal, `update games set host = $1`, [mal])
    await blocked('stranger makes a game for someone else', mal, `insert into games (code, host, mode) values ('ZZZZZZ', $1, 'classic')`, [alice])
    await blocked('stranger listens on the game channel', mal, `select can_use_channel('game:' || $1) as ok`, [g.id])
    await blocked('stranger listens to alice\'s notices', mal, `select can_use_channel('notices:' || $1) as ok`, [alice])
    await blocked('stranger invites into a game they are not in', mal, `insert into game_invites (game_id, from_user, to_user) values ($1, $2, $3)`, [g.id, mal, carol])
    await blocked('alice invites a stranger (not a friend)', alice, `insert into game_invites (game_id, from_user, to_user) values ($1, $2, $3)`, [g.id, alice, carol])
    const inv = await works('alice invites her friend bob', alice, `insert into game_invites (game_id, from_user, to_user) values ($1, $2, $3) returning id`, [g.id, alice, bob])
    await blocked('carol reads bob\'s invite code', carol, `select invite_code($1) as c`, [inv!.rows[0].id])
    await works('bob reads his invite code and joins', bob, `select join_game(invite_code($1))`, [inv!.rows[0].id])
    await blocked('non-host records a result', bob, `select record_result($1, $2)`, [g.id, bob])
    await as(db, mal, `select leave_game($1)`, [g.id]).catch(() => {})
    await blocked('mallory kicked someone out of alice\'s game', alice, `select 1 from games where id = $1 and jsonb_array_length(players) < 2`, [g.id])
    await blocked('proto key in a move', alice, `select patch_game($1, '[{"path":["__proto__","x"],"value":1}]')`, [g.id])
    let guesses = 0, joinedBy = null
    for (let i = 0; i < 300; i++) {
      try { const r = await as(db, mal, `select (join_game($1)).id`, [i === 299 ? g.code : 'AAAA' + String(i).padStart(2, '0')]); if (r.rows[0].id) joinedBy = i; else guesses++ } catch (e) { if (/slow|too many/i.test((e as Error).message)) break; guesses++ }
    }
    if (joinedBy === 299) { fail++; issues.push('join_game: 300 code guesses in a row, no limit') }
    else { pass++ }

    await blocked('post a fake result', mal, `insert into results (game_id, mode, winner, players) values ($1, 'classic', $2, array[$2]::uuid[])`, [g.id, mal])
    await blocked('post a fake Daily score', mal, `insert into daily_results (user_id, day, points, gf, ga, rating) values ($1, current_date, 9, 9, 0, 99)`, [mal])
    await blocked('read the Daily answers', mal, `select * from daily_puzzles`)
    await blocked('read other people\'s Daily moves', mal, `select * from daily_plays`)
    await blocked('open a Daily days ahead', mal, `select daily_today(current_date + 5)`)
    await blocked('read feedback', mal, `select * from feedback`)
    await blocked('read usage events', mal, `select * from events`)
    await blocked('read the private limits table', mal, `select * from private.hits`)
    await blocked('reset your own rate limit', mal, `delete from private.hits`)

    const s = await one(alice, `select id, code from create_season('Sunday League')`)
    await blocked('stranger reads the league table', mal, `select * from season_table($1)`, [s.id])
    await blocked('stranger reads league rows directly', mal, `select * from seasons`)
    await blocked('stranger adds himself via add_to_season', mal, `select add_to_season($1, $2)`, [s.id, mal])
    await works('alice adds her friend bob', alice, `select add_to_season($1, $2)`, [s.id, bob])
    guesses = 0; joinedBy = null
    for (let i = 0; i < 300; i++) {
      try { const r = await as(db, mal, `select (join_season($1)).id`, [i === 299 ? s.code : 'BBBB' + String(i).padStart(2, '0')]); if (r.rows[0].id) joinedBy = i; else guesses++ } catch (e) { if (/slow|too many/i.test((e as Error).message)) break; guesses++ }
    }
    if (joinedBy === 299) { fail++; issues.push('join_season: 300 code guesses in a row, no limit') }
    else { pass++ }

    await blocked('player opens the owner player list', mal, `select * from owner_players()`)
    await blocked('owner flag but no 6-digit code', boss, `select * from owner_players()`, [], 'aal1')
    await works('owner with 6-digit code', boss, `select count(*) from owner_players()`, [], 'aal2')
    await blocked('player messages someone as the team', mal, `select owner_message($1, 'hi')`, [alice])
    await blocked('player reads usage stats', mal, `select * from admin_events()`)
    await db.query(`insert into auth.mfa_factors (user_id, status) values ($1, 'verified')`, [carol])
    await blocked('stolen password, no code: read own profile', carol, `select username from profiles where id = $1`, [carol], 'aal1')
    await blocked('stolen password, no code: save progress', carol, `select save_progress('{"x":1}')`, [], 'aal1')
    await works('with the code: read own profile', carol, `select username from profiles where id = $1`, [carol], 'aal2')
    let rec = 0
    for (let i = 0; i < 10; i++) { try { await as(db, carol, `select use_recovery_code('AAAAA-AAAA${i}')`, [], 'aal1'); rec++ } catch { break } }
    if (rec > 5) { fail++; issues.push('recovery codes can be guessed fast')  } else { pass++ }

    await works('alice saves progress', alice, `select save_progress('{"xp":10}')`)
    await blocked('mallory loads alice\'s save', mal, `select load_progress() as d`)
    await blocked('mallory reads saves directly', mal, `select * from player_saves`)
    await db.query(`insert into public.notices (to_user, body) values ($1, 'secret for alice')`, [alice])
    await blocked('mallory reads alice\'s messages', mal, `select * from notices`)
    await as(db, mal, `select notice_read(1)`).catch(() => {})
    await blocked('mallory marked alice\'s message read', alice, `select 1 from notices where read_at is not null`)
    await blocked('visitor starts a game', null, `select create_game('classic')`)
    await works('visitor sends feedback', null, `select send_feedback('Guest', 'Nice game!')`)
    await as(db, mal, `select delete_my_account()`)
    const gone = await db.query<Record<string, number>>(`select (select count(*) from auth.users where id = $1) as alice, (select count(*) from auth.users where id = $2) as mal`, [alice, mal])
    if (gone.rows[0].alice == 1 && gone.rows[0].mal == 0) { pass++ } else { fail++; issues.push('delete_my_account') }

    expect(issues).toEqual([])
    expect(fail).toBe(0)
    expect(pass).toBeGreaterThan(60)
  }, 120_000)
})
