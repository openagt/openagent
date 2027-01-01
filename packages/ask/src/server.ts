import { projectSessions } from '@openagt/sessions'
import { answersPrompt, type Question, type QuestionAnswered, type InboxLine } from '@openagt/agent-driver'
import { act, type RpcHost } from '@openagt/ui/rpc'
import { saidOf } from './said.js'

// ask's server part (`@openagt/ui/rpc`): the answer the question's card sends, in the project of
// the session that asks. The answer is said to the session through its host, which hands it to the session
// while it works and resumes it with it once it has ended: the picked options' labels, read off
// the question as the session holds it, so only what the agent offered is picked; the person's own
// words, said the same way; or, of several questions, that one is left unanswered.

/** What the person answered: the options picked, with their own words or without. Neither: they left the question unanswered. */
export type Answer = { picked?: string | string[]; words?: string }

/** What the person answered a question and, in `next`, each question the agent asked with it ({@link Question.next}), in order. */
export type Answers = Answer & { next?: Answer[] }

/** What answering came to: what the agent was told, or in words why nothing was. */
export type Answered = { ok: true; said: string } | { ok: false; error: string }

/** The answer each question still open was given, by the project and the session, then the question's id: none for one left unanswered. */
const given = new Map<string, Map<string, string | undefined>>()

/** The answer being made to each session, by the project and the session: the next one waits for it. */
const answering = new Map<string, Promise<unknown>>()

/** Run `fn` once the answer before it to the same session is made: a second answer then finds the first given. */
function inTurn<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const turn = (answering.get(key) ?? Promise.resolve()).then(fn)
  const settled = turn.catch(() => {})
  answering.set(key, settled)
  void settled.then(() => {
    if (answering.get(key) === settled) answering.delete(key)
  })
  return turn
}

/** What one answer says to its question, read off the question as the session holds it; or in words why it says nothing. */
function answerOf(question: Question, given: unknown): QuestionAnswered | { error: string } {
  const input = (typeof given === 'object' && given !== null ? given : {}) as Record<string, unknown>
  if (input['picked'] === undefined && input['words'] === undefined) return { question: question.title }
  const { picked = [], words } = input
  const picks = [picked].flat()
  if (!picks.every(pick => typeof pick === 'string')) return { error: "every pick must be one of the question's options" }
  const known = question.options.filter(option => picks.includes(option.id)).length
  if (known !== picks.length) return { error: "every pick must be one of the question's options" }
  const own = text(words)
  if (words !== undefined && !own) return { error: 'your own answer is empty' }
  if (!question.multi && known + (own ? 1 : 0) !== 1) return { error: 'pick exactly one option' }
  return { question: question.title, answer: saidOf(question, { picked: picks, ...(own ? { words: own } : {}) }) }
}

/** A string of the input, trimmed; none for anything else. */
const text = (value: unknown): string | undefined => (typeof value === 'string' ? value.trim() : undefined)

/**
 * Answer question `question` that session `sessionId` waits on (#304, #1774). Answered once, a question
 * takes no second answer, from any tab, until the session goes on from it: the resumed session
 * writes its first line seconds later, and until then the question is still open.
 */
export const answer = act(async (host: RpcHost, input: { sessionId: string; question: string } & Answers): Promise<Answered> => {
  const sessionId = text(input?.sessionId)
  const id = text(input?.question)
  if (!sessionId || !id) return { ok: false, error: 'which session, and which of its questions?' }
  const key = `${host.root}\0${sessionId}`
  return inTurn(key, async (): Promise<Answered> => {
    const open = await projectSessions(host).questions(sessionId)
    const held = given.get(key)
    for (const asked of held?.keys() ?? []) if (!open.some(question => question.id === asked)) held?.delete(asked)
    if (held?.size === 0) given.delete(key)
    const question = open.find(each => each.id === id)
    if (!question) return { ok: false, error: 'This question is no longer open.' }
    if (held?.has(id)) {
      const before = held.get(id)
      return { ok: false, error: before === undefined ? 'Already answered' : `Already answered: ${before}` }
    }
    // The questions the agent asked with it are answered with it, in their order: the agent is told every answer at once.
    const rest = 'next' in input && Array.isArray(input.next) ? input.next : []
    const asked = [question, ...(question.next ?? [])]
    if (rest.length !== asked.length - 1) return { ok: false, error: `answer all ${asked.length} questions` }
    const answers: QuestionAnswered[] = []
    for (const [at, each] of [input, ...rest].entries()) {
      const one = answerOf(asked[at]!, each)
      if ('error' in one) return { ok: false, error: one.error }
      answers.push(one)
    }
    if (answers.every(each => each.answer === undefined)) return { ok: false, error: answers.length === 1 ? 'pick exactly one option' : 'answer at least one question' }
    const said = answersPrompt(answers)
    const [first] = answers as [QuestionAnswered]
    // One answer goes as the question and its answer; several go as the words they make.
    const line: InboxLine = answers.length === 1 && first.answer !== undefined ? { kind: 'answer', question: first.question, answer: first.answer } : { kind: 'message', text: said }
    const answered = first.answer
    try {
      await projectSessions(host).say(sessionId, line)
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
    given.set(key, new Map(given.get(key)).set(id, answered))
    return { ok: true, said }
  })
})
