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
export const askWords = (ask: Pick<Asked, 'text' | 'rethink'>): string => (ask.rethink ? 'A different try' : ask.text)
