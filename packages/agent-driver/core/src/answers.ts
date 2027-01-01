// The answer to a question a session stopped on goes back to its agent as one sentence, the same for
// every module that answers and every host that resumes: a reader of the session's prompts (the chat)
// reads the question and its answer back off them ({@link answeredQuestion}).

/**
 * The prompt that resumes the agent after the person answered its question. One wording for every
 * caller: the agent knows what it is working on from its session, so nothing else is said, and no
 * "do not ask again" tail, since a capable agent does not re-ask a settled question.
 */
export function continuationPrompt(question: string, answer: string): string {
  return `You paused to ask: "${question}". The user chose: ${answer}. Continue with that decision.`
}

/** A question the person answered, and what they said to it: no answer, they left it unanswered. */
export interface QuestionAnswered {
  question: string
  answer?: string
}

/**
 * What resumes the agent once the person answered every question it asked at once (Claude Code's
 * AskUserQuestion asks up to four): one line per question, in the order asked, one left unanswered
 * included. A single answer is said as {@link continuationPrompt} says it.
 */
export function answersPrompt(answers: readonly QuestionAnswered[]): string {
  const [first] = answers
  if (answers.length === 1 && first?.answer !== undefined) return continuationPrompt(first.question, first.answer)
  const lines = answers.map(({ question, answer }) => `"${question}": ${answer === undefined ? 'the user did not answer it' : `the user chose: ${answer}`}.`)
  return [`You paused to ask ${answers.length} questions.`, ...lines, 'Continue with those answers.'].join('\n')
}

/**
 * The question and the answer a prompt that answers one carries, or undefined for any other prompt.
 * A prompt that answers several at once carries the first, and the others in `next`, one left
 * unanswered with no answer.
 */
export function answeredQuestion(prompt: string): (QuestionAnswered & { next?: QuestionAnswered[] }) | undefined {
  const chose = /^You paused to ask: "([\s\S]*)"\. The user chose: ([\s\S]*)\. Continue with that decision\.$/.exec(prompt)
  if (chose) return { question: chose[1]!, answer: chose[2]! }
  const lines = prompt.split(/\n(?="|Continue with those answers\.$)/)
  const count = /^You paused to ask (\d+) questions\.$/.exec(lines[0] ?? '')
  if (!count || lines.length !== Number(count[1]) + 2 || lines.at(-1) !== 'Continue with those answers.') return undefined
  const answers: QuestionAnswered[] = []
  for (const line of lines.slice(1, -1)) {
    const one = /^"([\s\S]*)": the user (?:chose: ([\s\S]*)|did not answer it)\.$/.exec(line)
    if (!one) return undefined
    answers.push({ question: one[1]!, ...(one[2] !== undefined ? { answer: one[2] } : {}) })
  }
  const [first, ...next] = answers as [QuestionAnswered, ...QuestionAnswered[]]
  return { ...first, next }
}
