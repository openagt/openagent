// The prompts of Tickets' automations as cards (`chat.promptCards`), from what their shell lines printed. update-tickets' says an issue that changed, a line each, or a pull request that merged and the
// tickets it closes; plan-tickets' and triage's print the tickets their session queues work for, a JSON list of their
// paths: the chat says what the list is, then each. An output read as no such thing is shown as text.
import { ListTodo } from 'lucide-react'
import { GitHubMark } from '@openagt/ui/module'
import type { UiPrompt, UiPromptCard, UiPromptCards } from '@openagt/sessions-ui/parts'

/** `text` as Markdown shows it word for word: its marks are no Markdown. */
const plain = (text: string): string => text.replace(/[\\`*_{}[\]<>#~|]/g, '\\$&').replace(/^(\s*)([-+>])/gm, '$1\\$2').replace(/^(\s*\d+)([.)])/gm, '$1\\$2')

/** Someone's picture on GitHub, by their login. */
const avatar = (login: string): string => `https://github.com/${login}.png?size=32`

const LOGIN = String.raw`([\w-]+(?:\[bot\])?)`
/** `An issue changed: #2637, "Title" (<url>).`, `A pull request merged: #2650, "Title" (<url>), merged by @x.`, then `- It closes the ticket "Title" (tickets/<file>).` for each ticket it closes. */
const CHANGED = /^An issue changed: #(\d+), "(.*)" \((\S+)\)\.$/
const MERGED = new RegExp(String.raw`^A pull request merged: #(\d+), "(.*)" \((\S+)\)(?:, merged by @${LOGIN})?\.$`)
const CLOSES = /^- It closes the ticket "(.*)" \(tickets\/\S+\)\.$/

/** What the list an automation printed is, by the automation: said over its entries. */
const LISTS: Record<string, string> = {
  'plan-tickets': 'Tickets that need a plan',
  'triage quick': 'Quick wins and settled work to queue',
  'triage consensual': 'Consensual work to queue',
}

/** The prompt of one of Tickets' automations, as cards; none for another prompt, or one that reads as none. */
export function ticketsCards(prompt: UiPrompt): UiPromptCards | undefined {
  const cards = prompt.automation === 'update-tickets' ? syncItems(prompt.text) : listedItems(prompt)
  return cards !== undefined ? { cards } : undefined
}

/** update-tickets' lines: each issue that changed, each pull request that merged with the tickets it closes. */
function syncItems(printed: string): UiPromptCard[] | undefined {
  const items: UiPromptCard[] = []
  // The last card is a merged pull request's: the tickets it closes go under it.
  let mergedLast = false
  for (const line of printed.split('\n')) {
    const changed = CHANGED.exec(line)
    const merged = MERGED.exec(line)
    const closes = CLOSES.exec(line)
    if (changed) {
      items.push({ icon: GitHubMark, heading: 'Changed on GitHub ·', place: { label: `issue #${changed[1]}`, url: changed[3]! }, body: plain(changed[2]!) })
      mergedLast = false
    } else if (merged) {
      const [, number, title, url, login] = merged
      items.push({ ...(login !== undefined ? { image: avatar(login), heading: `@${login} merged` } : { icon: GitHubMark, heading: 'Merged on GitHub ·' }), place: { label: `PR #${number}`, url: url! }, body: plain(title!) })
      mergedLast = true
    } else if (closes && mergedLast) {
      const last = items.at(-1)!
      last.note = [...(last.note !== undefined ? [last.note] : []), `Closes the ticket ${closes[1]}`].join('\n')
    } else if (line.trim() !== '') return undefined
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

/** plan-tickets' and triage's list: what it is, and its entries; none for an automation of no such list. */
function listedItems({ automation, text, shortened }: UiPrompt): UiPromptCard[] | undefined {
  const what = automation !== undefined && Object.hasOwn(LISTS, automation) ? LISTS[automation] : undefined
  const entries = what !== undefined ? listOf(text, shortened === true) : undefined
  return what !== undefined && entries !== undefined ? [{ icon: ListTodo, heading: what, entries, ...(shortened ? { note: 'More were listed' } : {}) }] : undefined
}
