// What the checks of Tickets' automations printed, read back into the things the chat draws, each on its own
// (`chat.scheduled`). update-tickets' says an issue that changed, a line each, or a pull request that merged and the
// tickets it closes; plan-tickets' and triage's print the tickets their session queues work for, a JSON list of their
// paths: the chat says what the list is, then each. A text read as no such thing is shown as it was printed.
import type { UiScheduledCheck, UiScheduledItem } from '@openagt/ui/module'

const LOGIN = String.raw`([\w-]+(?:\[bot\])?)`
/** `An issue changed: #2637, "Title" (<url>).`, `A pull request merged: #2650, "Title" (<url>), merged by @x.`, then `- It closes the ticket "Title" (tickets/<file>).` for each ticket it closes. */
const CHANGED = /^An issue changed: #(\d+), "(.*)" \((\S+)\)\.$/
const MERGED = new RegExp(String.raw`^A pull request merged: #(\d+), "(.*)" \((\S+)\)(?:, merged by @${LOGIN})?\.$`)
const CLOSES = /^- It closes the ticket "(.*)" \(tickets\/\S+\)\.$/

/** What the list a row's check printed is, by the row: said over its entries. */
const LISTS: Record<string, string> = {
  'plan-tickets': 'Tickets that need a plan',
  'triage quick': 'Quick wins and settled work to queue',
  'triage consensual': 'Consensual work to queue',
}

/** What the check of Tickets' row `check.row` printed, as items; none when it reads as none. */
export function ticketsItems(printed: string, check: UiScheduledCheck): UiScheduledItem[] | undefined {
  return check.row === 'update-tickets' ? syncItems(printed) : listedItems(printed, check)
}

/** update-tickets' lines: each issue that changed, each pull request that merged with the tickets it closes. */
function syncItems(printed: string): UiScheduledItem[] | undefined {
  const items: UiScheduledItem[] = []
  for (const line of printed.split('\n')) {
    const changed = CHANGED.exec(line)
    const merged = MERGED.exec(line)
    const closes = CLOSES.exec(line)
    const last = items.at(-1)
    if (changed) items.push({ kind: 'changed', place: { label: `issue #${changed[1]}`, url: changed[3]! }, title: changed[2]! })
    else if (merged) items.push({ kind: 'merged', ...(merged[4] !== undefined ? { login: merged[4] } : {}), place: { label: `PR #${merged[1]}`, url: merged[3]! }, title: merged[2]!, tickets: [] })
    else if (closes && last?.kind === 'merged') last.tickets.push(closes[1]!)
    else if (line.trim() !== '') return undefined
  }
  return items.length > 0 ? items : undefined
}

/** A JSON list of texts, its entries trimmed, the empty ones left out; one the scheduler cut after a whole line, closed where it was cut. None for anything else. */
function listOf(printed: string, cut: boolean): string[] | undefined {
  let value: unknown
  try {
    value = JSON.parse(cut ? `${printed.trimEnd().replace(/,$/, '')}]` : printed)
  } catch {
    return undefined
  }
  if (!Array.isArray(value) || !value.every(entry => typeof entry === 'string')) return undefined
  const entries = (value as string[]).map(entry => entry.trim()).filter(entry => entry !== '')
  return entries.length > 0 ? entries : undefined
}

/** plan-tickets' and triage's list: what it is, and its entries; none for a row of no such list. */
function listedItems(printed: string, check: UiScheduledCheck): UiScheduledItem[] | undefined {
  const what = LISTS[check.row]
  const entries = what !== undefined ? listOf(printed, check.cut === true) : undefined
  return what !== undefined && entries !== undefined ? [{ kind: 'listed', what, entries, ...(check.cut ? { cut: true as const } : {}) }] : undefined
}
