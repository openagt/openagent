import { answeredQuestion, type QuestionAnswered, type RunEvent } from '@openagt/hooks'

// The person's answer to what the agent asked, read back from the sentence the agent was sent: the chat shows the
// questions on the agent's side, and the answers as the person's message.

/** A question answered or skipped, with the word or two that name it, when the agent gave some. */
export interface Answered extends QuestionAnswered {
  header?: string
}

/** The header of each question the log asks, by the question. */
export function questionHeaders(events: readonly RunEvent[]): ReadonlyMap<string, string> {
  const asked = events.flatMap(e => (e.kind === 'choice' ? [e, ...(e.next ?? [])] : []))
  return new Map(asked.flatMap(({ title, header }) => (header !== undefined ? [[title, header]] : [])))
}

/** Every question the message `text` answers, in the order asked; none when it is no answer. */
export function answersIn(text: string, headers: ReadonlyMap<string, string>): Answered[] | undefined {
  const answered = answeredQuestion(text)
  if (answered === undefined) return undefined
  const { next = [], ...first } = answered
  return [first, ...next].map(one => {
    const header = headers.get(one.question)
    return header !== undefined ? { ...one, header } : one
  })
}

/**
 * The answers as the message the person sent: the answer alone to a question alone, else one a line, each after its
 * question's header. None when they skipped every question: they said nothing.
 */
export function answerMessage(answers: readonly Answered[]): string | undefined {
  const said = answers.flatMap(({ header, answer }) => (answer === undefined ? [] : [answers.length > 1 && header !== undefined ? `${header}: ${answer}` : answer]))
  return said.length > 0 ? said.join('\n') : undefined
}

/** The sentence `text` the agent was sent for the `answers`, cut where the person's own words start and end. */
export function answerPieces(text: string, answers: readonly Answered[]): { text: string; own: boolean }[] {
  const pieces: { text: string; own: boolean }[] = []
  const CHOSE = 'he user chose: '
  let from = 0
  for (const { question, answer } of answers) {
    const asked = text.indexOf(`"${question}"`, from)
    if (answer === undefined || asked < 0) continue
    const at = text.indexOf(CHOSE, asked + question.length + 2) + CHOSE.length
    pieces.push({ text: text.slice(from, at), own: false }, { text: answer, own: true })
    from = at + answer.length
  }
  return [...pieces, { text: text.slice(from), own: false }]
}
