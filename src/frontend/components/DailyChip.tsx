import { CalendarCheck, Fire } from '@phosphor-icons/react'
import { dayKey, loadDaily, streakOf } from '../../game/engine/daily'
import { KINDS, kindFor } from '../../game/engine/puzzles'

/** Top-bar entry to the Daily that says today's game, whether it's done, and the streak. */
export default function DailyChip({ onOpen }: { onOpen: () => void }) {
  const today = dayKey()
  const history = loadDaily()
  const result = history[today]?.result
  const streak = streakOf(history, today)
  return (
    <button className={`daily-chip ${result ? 'done' : ''}`} onClick={onOpen} title="One puzzle a day, the same for everyone. The game changes every day.">
      <CalendarCheck weight="fill" />
      <span className="daily-chip-copy">
        <b>Daily<span className="daily-chip-wide"> · {KINDS[history[today]?.kind ?? kindFor(today)].name}</span></b>
        <span>{result ? <>Today <b className="num">{result.points}/9</b> · new puzzle at midnight</> : <>Today: {KINDS[kindFor(today)].blurb}</>}</span>
      </span>
      {!result && <span className="dot" aria-label="not played today" />}
      {streak > 0 && <span className="streak" title="Days in a row you've played the Daily"><Fire weight="fill" /> <span className="num">{streak}</span><span className="daily-chip-wide">-day streak</span></span>}
    </button>
  )
}
