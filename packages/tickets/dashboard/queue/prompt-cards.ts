// work-queue's prompt as a card (`chat.promptCards`): its output, the queue's open entries, a JSON list of texts, shows
// the entry its session works, the first, and how many more wait. An output read as no such list is shown as text.
import { ListTodo } from 'lucide-react'
import type { UiPrompt, UiPromptCards } from '@openagt/sessions-ui/parts'

/** The work-queue automation's prompt as the card of the entry its session works; none for another prompt, or one that reads as no list of texts. */
export function queueCards({ text, automation, shortened }: UiPrompt): UiPromptCards | undefined {
  if (automation?.split(' ')[0] !== 'work-queue') return undefined
  let value: unknown
  try {
    value = JSON.parse(shortened ? `${text.trimEnd().replace(/,$/, '')}]` : text)
  } catch {
    return undefined
  }
  if (!Array.isArray(value) || !value.every(entry => typeof entry === 'string')) return undefined
  const entries = (value as string[]).map(entry => entry.trim()).filter(entry => entry !== '')
  if (entries.length === 0) return undefined
  const more = entries.length - 1
  // A list cut short: how many wait is not known.
  const note = shortened ? 'More wait in the queue' : more > 0 ? `${more === 1 ? '1 more waits' : `${more} more wait`} in the queue` : undefined
  return { cards: [{ icon: ListTodo, heading: 'From the queue', entries: [entries[0]!], ...(note !== undefined ? { note } : {}) }] }
}
