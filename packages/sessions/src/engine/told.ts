import type { DriverEvent, ToldPart } from '@openagt/agent-driver'
import type { AnyDiaryLine } from '../record.js'

/**
 * What the agent's conversation was told besides the person's words (#2527): the texts handed over
 * with its messages (where its pushes go, that OpenAgent brings it its comments), and the publish
 * sentence it was told last. Each goes once: a later message, a resume of the same conversation too,
 * carries a part again only when it changed, as a new "When it finishes" pick. A conversation that
 * starts afresh has been told nothing.
 */
export class Told {
  private readonly texts: string[] = []
  private sentence: string | undefined

  /**
   * What the conversation `agentProviderSessionId` was told in the record's earlier messages: each message is
   * that conversation's when the `agent-provider-session` line after it names it. None named: a fresh one.
   */
  static from(diary: readonly AnyDiaryLine[], agentProviderSessionId: string | undefined): Told {
    const told = new Told()
    if (agentProviderSessionId === undefined) return told
    // The messages from one start to the next, taken in once the conversation they went to is named.
    let lines: AnyDiaryLine[] = []
    let named: string | undefined
    const close = (): void => {
      if (named === agentProviderSessionId) for (const line of lines) told.take(line)
      lines = []
      named = undefined
    }
    for (const line of diary) {
      if (line.kind === 'start') close()
      if (line.kind === 'start' || line.kind === 'steered') lines.push(line)
      if (line.kind === 'agent-provider-session' && named === undefined && typeof line['agentProviderSessionId'] === 'string') named = line['agentProviderSessionId']
    }
    close()
    return told
  }

  /** Take in what a message that went says went with it: its `start`, or its `steered` once the agent read it. */
  heard(event: DriverEvent): void {
    if (event.type === 'start' || event.type === 'steered') this.take({ kind: event.type, ...event })
  }

  private take(line: AnyDiaryLine): void {
    if (typeof line['attached'] === 'string') this.texts.push(line['attached'])
    if (typeof line['added'] === 'string') this.sentence = line['added']
  }

  /** A fresh conversation: it was told nothing. */
  forget(): void {
    this.texts.length = 0
    this.sentence = undefined
  }

  /** Of `parts`, the ones the conversation was not handed yet, word for word. */
  newParts(parts: readonly ToldPart[]): ToldPart[] {
    return parts.filter(part => !this.texts.some(text => text.includes(part.text)))
  }

  /** Whether the conversation was told a publish sentence: one taken away is said then. */
  hasSentence(): boolean {
    return this.sentence !== undefined
  }

  /** The publish sentence, when it is not the one the conversation was told last. */
  newSentence(line: string | undefined): string | undefined {
    return line !== this.sentence ? line : undefined
  }
}
