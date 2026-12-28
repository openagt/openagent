import type { Question } from '@openagt/agent-driver'

// What a question's answer says to the agent, written from what was picked and read back from it:
// the picked options' labels in their order, then the person's own words, parted by commas. One
// place for both, so the card shown once a question is answered marks what the agent was told.

/** What is said where several may be picked and none is. */
const NONE = '(none)'

/** The options picked, by id, and the person's own words. */
export interface Picks {
  picked: string[]
  words?: string
}

/** What the agent is told of these picks. */
export function saidOf(question: Pick<Question, 'options'>, { picked, words }: Picks): string {
  const labels = question.options.filter(option => picked.includes(option.id)).map(option => option.label)
  return [...labels, ...(words ? [words] : [])].join(', ') || NONE
}

/** The picks the agent was told of so: what names no option is the person's own words. */
export function picksIn(question: Pick<Question, 'options' | 'multi'>, said: string): Picks {
  if (!question.multi) {
    const option = question.options.find(({ label }) => label === said)
    return option ? { picked: [option.id] } : { picked: [], words: said }
  }
  if (said === NONE) return { picked: [] }
  const picked: string[] = []
  let words = said
  for (const { id, label } of question.options) {
    if (words !== label && !words.startsWith(`${label}, `)) continue
    picked.push(id)
    words = words.slice(label.length + 2)
  }
  return { picked, ...(words !== '' ? { words } : {}) }
}
