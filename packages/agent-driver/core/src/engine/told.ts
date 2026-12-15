import type { DriverEvent, ListedSkill, ToldPart } from '@openagt/hooks'
import type { AnyDiaryLine } from '../record.js'

/**
 * What the agent's conversation was told besides the person's words (#2527): the texts handed over
 * with its messages (where its pushes go, that OpenAgent brings it its comments), the publish
 * sentence it was told last, and the skills it was given. Each goes once: a later message, a resume
 * of the same conversation too, carries a part again only when it changed, as a new "When it
 * finishes" pick. A conversation that starts afresh has been told nothing.
 */
export class Told {
  private readonly texts: string[] = []
  private sentence: string | undefined
  private readonly skills = new Set<string>()

  /**
   * What the conversation `sessionId` was told in the record's earlier messages: each message is
   * that conversation's when the `session` line after it names it. None named: a fresh one.
   */
  static from(diary: readonly AnyDiaryLine[], sessionId: string | undefined): Told {
    const told = new Told()
    if (sessionId === undefined) return told
    // The messages from one start to the next, taken in once the conversation they went to is named.
    let lines: AnyDiaryLine[] = []
    let named: string | undefined
    const close = (): void => {
      if (named === sessionId) for (const line of lines) told.take(line)
      lines = []
      named = undefined
    }
    for (const line of diary) {
      if (line.kind === 'start') close()
      if (line.kind === 'start' || line.kind === 'steered') lines.push(line)
      if (line.kind === 'session' && named === undefined && typeof line['sessionId'] === 'string') named = line['sessionId']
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
    if (line.kind === 'start' && Array.isArray(line['skills'])) for (const skill of line['skills'] as ListedSkill[]) this.skills.add(skillKey(skill))
  }

  /** A fresh conversation: it was told nothing. */
  forget(): void {
    this.texts.length = 0
    this.sentence = undefined
    this.skills.clear()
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

  /** Of `skills`, the ones the conversation was not given yet, or not with that description. */
  newSkills(skills: readonly ListedSkill[]): ListedSkill[] {
    return skills.filter(skill => !this.skills.has(skillKey(skill)))
  }
}

const skillKey = (skill: ListedSkill): string => `${skill.name}\n${skill.description ?? ''}`
