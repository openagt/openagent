import type { RunEvent } from '@openagt/hooks'

// A run whose agent waits on the person while it looks at work (#2394): the agent ended its turn on
// a message that asks the person for something (an approval, a code to enter, a login) and waits,
// idle, on a command it left in the background, which watches for it. The run is running, and the
// page said Working for 33 minutes while the person was the one awaited. Read off the run's events,
// it waits on them as a question does.

/**
 * What a sentence asks of the person: their approval, a code, a login, their doing something first.
 * Approval only as theirs to give: a report that something "needed approval" asks nothing.
 */
const ASKS = /\bfrom you\b|\bfor you to\b|\byou(?:'ll| will)? need to\b|\bneeds? (?:you|your)\b|\byour approval\b|(?:^|:\s+)approve\b|\bplease (?:approve|enter|run|confirm|log ?in|sign ?in|authori[sz]e|grant|accept|add)\b|\benter (?:the |this )?code\b|github\.com\/login\/device|\bwaiting (?:for|on) (?:you|your)\b|\bonce you\b/i

/** The message's sentences, its markdown taken off. */
function sentencesOf(text: string): string[] {
  return text
    .split(/\n+/)
    .map(line => line.replace(/\*\*|__|`/g, '').replace(/^\s*(?:#+|[-*]|\d+\.)\s+/, '').trim())
    .flatMap(line => line.split(/(?<=[.!?])\s+/))
    .filter(sentence => sentence !== '')
}

/** The line a list says of what is needed: the message's first sentence that asks, cut short. Nothing when none asks. */
function neededOf(text: string): string | undefined {
  const sentence = sentencesOf(text).find(sentence => ASKS.test(sentence))
  if (sentence === undefined) return undefined
  return sentence.length > 160 ? `${sentence.slice(0, 159).trimEnd()}…` : sentence
}

/**
 * What the run's agent waits on the person for, when its turn ended on a message that asks them
 * for something and it is idle on work in the background (its driver said what it waits on, and
 * has said nothing since): the message's sentence that asks, and when it said it. Nothing for an agent
 * at work, or one whose waiting asks nothing of the person.
 */
export function personAsked(events: readonly RunEvent[]): { needed: string; at?: string } | undefined {
  let idle = false
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]!
    if (e.kind !== 'driver') continue
    const driven = e.event
    if (driven.type === 'start') return undefined
    if (driven.type === 'background') {
      if (driven.tasks.length === 0) return undefined
      idle = true
      continue
    }
    if (driven.type === 'text' && driven.subagent === undefined) {
      const needed = idle ? neededOf(driven.text) : undefined
      if (needed === undefined) return undefined
      return { needed, ...(e.at !== undefined ? { at: e.at } : {}) }
    }
    // The agent did something since it went idle: it is at work, whatever it waits on.
    if (!idle && (driven.type === 'action' || driven.type === 'thinking' || driven.type === 'output')) return undefined
  }
  return undefined
}
