import { useEffect, useRef, useState } from 'react'
import { asksOf, type Asked, type SeenComment } from '../../src/thread.js'

// The asks of a design, across its threads: every word a person sent the agent, with the agent's
// answer to it once it came. The page lists them, the newest first, each with its Undo.

/** One ask of a design: the ask, the comment whose thread it is in, and whether it is its thread's last. */
export interface DesignAsk extends Asked {
  comment: SeenComment
  /** The last ask of its thread: the one the agent can be asked to try again. */
  last: boolean
}

/** When an ask last moved: when its answer came, else when it was asked. */
const movedAt = (ask: Asked): string => ask.answer?.reply.at ?? ask.at

/** Every ask of the design's comments, the newest first. */
export function designAsks(comments: readonly SeenComment[]): DesignAsk[] {
  return comments
    .flatMap(comment => {
      const asks = asksOf(comment)
      return asks.map((ask, at) => ({ ...ask, comment, last: at === asks.length - 1 }))
    })
    .sort((a, b) => movedAt(b).localeCompare(movedAt(a)))
}

/** Whether the agent can be asked for a different try at an ask: it answered, the ask is its thread's last, and the thread is open. */
export const canRethink = (ask: DesignAsk): boolean => ask.last && ask.answer !== undefined && ask.comment.resolved === undefined

/** An ask's own words: a call for a different try says so in ours. */
export const askWords = (ask: Pick<Asked, 'text' | 'rethink'>): string => (ask.rethink ? 'Try this a different way' : ask.text)

/** Where an ask is, among the asks of a design: its comment, and its word. */
export const askKey = (ask: Pick<DesignAsk, 'comment' | 'word'>): string => `${ask.comment.id}:${ask.word}`

/** The first line of some words, for a row that is one line. */
export const firstLine = (text: string): string => text.split('\n').find(line => line.trim() !== '') ?? ''

/**
 * The asks the agent answered while the page is open, the newest last, as they are now (an answer
 * undone since says so); not those answered before, which wait to be opened. `read`: the comments
 * are this OpenAgent's answer of now, not a page's remembered copy.
 */
export function useLanded(comments: readonly SeenComment[], read: boolean): { landed: DesignAsk[]; dismiss: (key: string) => void } {
  const asks = designAsks(comments)
  const last = asks.find(ask => ask.answer)?.answer?.reply.at
  // The last answer there was when the comments were last read; null until they are read once.
  const seen = useRef<string | null>(null)
  const [keys, setKeys] = useState<readonly string[]>([])
  useEffect(() => {
    if (!read) return
    const was = seen.current
    seen.current = last ?? ''
    if (was === null) return
    const fresh = asks.filter(ask => ask.answer && ask.answer.reply.at > was).map(askKey)
    if (fresh.length > 0) setKeys(keys => [...keys.filter(key => !fresh.includes(key)), ...fresh.reverse()])
    // `last` says all of `asks` that matters here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [read, last])
  return {
    landed: keys.flatMap(key => asks.filter(ask => ask.answer && askKey(ask) === key)),
    dismiss: key => setKeys(keys => keys.filter(each => each !== key)),
  }
}
