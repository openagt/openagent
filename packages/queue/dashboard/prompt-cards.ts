// work-queue's prompt as a card (`chat.promptCards`): its output, the queue's open entries, a JSON list of texts, shows
// the entry its session works, the first, and how many more wait. An output read as no such list is shown as text.
import type { UiPrompt, UiPromptCard } from '@openagt/hooks/ui'

/** The work-queue automation's prompt as the card of the entry its session works; none for another prompt, or one that reads as no list of texts. */
export function queueCards({ text, automation, shortened }: UiPrompt): UiPromptCard[] | undefined {
  if (automation?.split(' ')[0] !== 'work-queue') return undefined
  let value: unknown
  try {
    value = JSON.parse(shortened ? `${text.trimEnd().replace(/,$/, '')}]` : text)
  } catch {
    return undefined
  }
  if (!Array.isArray(value) || !value.every(entry => typeof entry === 'string')) return undefined
  const entries = (value as string[]).map(entry => entry.trim()).filter(entry => entry !== '')
  return entries.length > 0 ? [{ kind: 'queued', entry: entries[0]!, more: entries.length - 1, ...(shortened ? { shortened } : {}) }] : undefined
}
