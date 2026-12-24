// What work-queue's check printed, the queue's open entries, a JSON list of texts, read back into what the chat draws
// (`chat.scheduled`): the entry its session works, the first, and how many more wait. A text read as no such list is shown
// as it was printed.
import type { UiScheduledCheck, UiScheduledItem } from '@openagt/ui/module'

/** What work-queue's check printed, as the entry its session works; none when it reads as no list of texts. */
export function queueItems(printed: string, check: UiScheduledCheck): UiScheduledItem[] | undefined {
  let value: unknown
  try {
    value = JSON.parse(check.cut ? `${printed.trimEnd().replace(/,$/, '')}]` : printed)
  } catch {
    return undefined
  }
  if (!Array.isArray(value) || !value.every(entry => typeof entry === 'string')) return undefined
  const entries = (value as string[]).map(entry => entry.trim()).filter(entry => entry !== '')
  return entries.length > 0 ? [{ kind: 'queued', entry: entries[0]!, more: entries.length - 1, ...(check.cut ? { cut: true as const } : {}) }] : undefined
}
