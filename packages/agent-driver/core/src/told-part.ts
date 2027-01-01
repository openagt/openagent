// What a session tells its agent with a message, beside the person's words: each part with who tells it. The agent reads
// them as one text; a session's log keeps that text whole, and how long each part of it is, so a reader says who put what there (#2820).

/** One text a session tells its agent. */
export interface ToldPart {
  text: string
  /** The plugin that tells it, by its package (`@openagt/ask`); none for OpenAgent's own. */
  plugin?: string
}

/** How long one part of a text is, and the plugin that told it: the parts stand in their order, an empty line between two. */
export interface PartLength {
  length: number
  plugin?: string
}

const BETWEEN = '\n\n'

/** The parts as the one text the agent reads, and how long each is; nothing for no part. */
export function joinParts(parts: readonly ToldPart[] = []): { attached?: string; attachedParts?: PartLength[] } {
  if (parts.length === 0) return {}
  return {
    attached: parts.map(part => part.text).join(BETWEEN),
    attachedParts: parts.map(({ text, plugin }) => ({ length: text.length, ...(plugin !== undefined ? { plugin } : {}) })),
  }
}

/** The parts of a text {@link joinParts} made; the text as one part, OpenAgent's own, where nothing says its parts. */
export function splitParts(attached: string, lengths: readonly PartLength[] = [{ length: attached.length }]): ToldPart[] {
  let at = 0
  return lengths.map(({ length, plugin }) => {
    const text = attached.slice(at, at + length)
    at += length + BETWEEN.length
    return { text, ...(plugin !== undefined ? { plugin } : {}) }
  })
}
