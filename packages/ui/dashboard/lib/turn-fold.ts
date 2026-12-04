// A finished turn in the chat is one line and its answer, as T3 Code folds one: "Worked for
// 12m 40s", then what the agent said last. The steps it took and what it wrote on the way are
// behind that line, one click away. A turn still going on, one that failed, and one that said
// nothing at its end are shown whole.

import type { RunEvent } from '@openagt/hooks'

/** What the chat knows of a row, for folding its turn. */
export interface FoldRow {
  /** The prompt that opens a turn. */
  boundary: boolean
  /** The agent's own words: a reply of the turn. */
  reply: boolean
  /** A run of the agent's steps. */
  steps: boolean
  /** A reply the fold never hides: the one a question follows, the one the person answered with a message. */
  kept: boolean
  /** The row reports a failure. */
  failure: boolean
}

/** One folded turn: its line stands under its prompt, and `hidden` are the rows behind it. */
export interface TurnFold<Row> {
  /** The turn's prompt; `undefined` for the rows before the first prompt shown. */
  prompt: Row | undefined
  /** What the agent said last: the row the fold ends at, always shown. */
  answer: Row
  hidden: Set<Row>
}

/** The folds of the chat's rows, in their order. `open`: the last turn still goes on, so it is shown whole. */
export function turnFolds<Row>(rows: readonly Row[], says: (row: Row) => FoldRow, open: boolean): TurnFold<Row>[] {
  const folds: TurnFold<Row>[] = []
  const turns: { prompt: Row | undefined; rows: Row[] }[] = [{ prompt: undefined, rows: [] }]
  for (const row of rows) {
    if (says(row).boundary) turns.push({ prompt: row, rows: [] })
    else turns[turns.length - 1]!.rows.push(row)
  }
  turns.forEach((turn, at) => {
    if (open && at === turns.length - 1) return
    const said = turn.rows.map(row => ({ row, ...says(row) }))
    if (said.some(row => row.failure)) return
    const last = [...said].reverse().find(row => row.reply)
    if (last === undefined) return
    const hidden = said.filter(row => row.steps || (row.reply && row !== last && !row.kept)).map(row => row.row)
    if (hidden.length === 0) return
    folds.push({ prompt: turn.prompt, answer: last.row, hidden: new Set(hidden) })
  })
  return folds
}

/**
 * How long the agent worked in each turn, by the turn's prompt (`undefined`: the events before the
 * first prompt): from the prompt to the turn's end, and from each time it was woken after that end
 * to the next one. The time it stood idle between two of those is not work.
 */
export function turnWork(events: readonly RunEvent[]): Map<RunEvent | undefined, number> {
  const work = new Map<RunEvent | undefined, number>()
  let prompt: RunEvent | undefined
  let from: number | undefined
  let last: number | undefined
  const close = (): void => {
    if (from !== undefined && last !== undefined && last > from) work.set(prompt, (work.get(prompt) ?? 0) + last - from)
    from = undefined
    last = undefined
  }
  for (const e of events) {
    const at = e.at === undefined ? undefined : Date.parse(e.at)
    if (e.kind === 'driver' && e.event.type === 'start') {
      close()
      prompt = e
      from = at
      continue
    }
    if (at === undefined || Number.isNaN(at)) continue
    if (e.kind !== 'driver') continue
    from ??= at
    last = at
    if (e.event.type === 'result') close()
  }
  close()
  return work
}
