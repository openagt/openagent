import { defineModule } from '@openagt/plugins'
import type { AppAttention, AttentionItem, UiPlugin } from '@openagt/ui/plugin'
import { metaOf, sessionName, sessionsOf } from '@openagt/sessions'
import type { SessionContext, SessionPlugin } from '@openagt/sessions/plugin'
import type { SkillsPlugin } from '@openagt/skills/plugin'
import { parseQuestion } from './question.js'

// ask, a plugin kept per project (#2394), on until a person switches it off: how an agent asks the
// person to decide instead of guessing. Its skill teaches the `await-choices` block, so an agent
// provider with a tool of its own to ask with, as Claude Code's, is given none: it would ask that way
// instead. Its session step has the session ask: the question a turn ends on, the agent's tool's or its
// block's, ends the session waiting for the answer, which the question's card sends (`./server`,
// `./dashboard`); "Needs answer" says the sessions that wait. Without it, a session that asks just ends,
// and the person replies with a message. Its step also tells the agent that a person answers it.

/** What every list says of a session waiting on its question. */
export const NEEDS_ANSWER = 'Needs answer'

/**
 * What the agent is told once in its conversation: a person reads the session and answers it. An
 * agent provider OpenAgent runs is told by its own program that it runs non-interactively (Claude
 * Code's print mode), and took that for nobody answering: it skipped the questions a skill has it
 * ask first ("Nobody was here to answer the setup questions"). A session nobody answers (an
 * automation's, the queue's, a reply on GitHub) says so in its task, and that still stands. What
 * the agent needs the person to do is asked as a question too: only a question makes "Needs
 * answer", and a session whose turn ended on a message that asked them to sign in waited on nobody's list.
 */
export const PERSON_ANSWERS =
  'A person reads this session and answers your questions, unless your task says nobody will answer you. Your own program may say it runs non-interactively: that is how OpenAgent runs it, and does not mean nobody answers. When you need them to do something (sign in, approve, enter a code), ask it as a question, never only in a message: a message tells them nothing waits on them.'

/** The session asks the person: a turn that ends on a question, its agent's tool's or the block's, ends the session waiting. Its agent is told a person answers. */
function asks(ctx: SessionContext): void {
  ctx.asking = { questionIn: parseQuestion }
  ctx.context.push({ text: PERSON_ANSWERS })
}

/**
 * What waits on the person in the project, or in the sessions with none: each session waiting on a
 * question, by the one it asks now, the newest session first. A session whose questions cannot be read waits
 * on none it can be asked; sessions that cannot be read fail it, so nobody takes them for waiting on nothing.
 */
const needsAnswer: AppAttention = async ({ project, waiting }, { plugins }) => {
  if (!waiting) return []
  const sessions = sessionsOf(plugins)
  const asking = (await sessions.list(project)).map(metaOf).filter(session => session.status === 'waiting').sort((a, b) => b.startedAt.localeCompare(a.startedAt))
  const items = await Promise.all(
    asking.map(async (session): Promise<AttentionItem[]> => {
      const question = (await sessions.questions({ id: session.id, ...(project ? { project } : {}) }).catch(() => [])).at(-1)
      if (!question) return []
      return [
        {
          kind: 'waiting',
          scope: 'session',
          session: session.id,
          // A question's id is the time it was asked, which another session's question can share.
          id: `${session.id}:${question.id}`,
          words: NEEDS_ANSWER,
          title: sessionName({ title: session.title, prompt: session.intent }, session.branch) ?? session.id,
          detail: question.title,
          mark: 'question',
          since: session.updatedAt,
        },
      ]
    }),
  )
  return items.flat()
}

export default defineModule<SessionPlugin & SkillsPlugin & UiPlugin>({
  name: 'ask',
  plugin: { scope: 'project', label: 'Ask', about: 'An agent asks you a question in the chat and waits for your answer.' },
  sessions: { beforeAgent: asks },
  ui: { attention: needsAnswer },
  skills: { sessionSkills: ({ agent }) => (agent?.ownQuestionTool ? [] : [{ name: 'ask', dir: new URL('../', import.meta.url) }]) },
})
