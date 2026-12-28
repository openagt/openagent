import { byField, type By, type InboxLine } from '@openagt/agent-driver'
import type { RunAct, RunFacts, RunFeedEvent, RunInput, RunRef, RunRequest, RunStatus, RunSummary } from '@openagt/hooks'
import type { Sessions } from './sessions.js'

/** Sessions that live in memory: a test emits their events and ends them. */
export interface FakeSessions extends Sessions {
  /** Every start asked, in order. */
  readonly requests: readonly RunRequest[]
  /** The sessions that went on after they had ended, each with what it went on with. */
  readonly resumed: readonly { id: string; input: RunInput }[]
  /** The lines said to a working session, in order. */
  readonly steered: readonly { id: string; line: InboxLine }[]
  readonly stopped: readonly { id: string; force: boolean; by?: By }[]
  /** What was done to a session from outside its agent, as its log would keep it ({@link Sessions.note}). */
  readonly noted: readonly { id: string; act: RunAct }[]
  /** What was written down on a session's record ({@link Sessions.record}). */
  readonly recorded: readonly { id: string; facts: RunFacts }[]
  /** A session's next event: its streams get it. */
  emit(id: string, event: RunFeedEvent): void
  /** A session ends: its streams end after the events they have not read yet. */
  end(id: string, status: Exclude<RunStatus, 'working'>): void
}

export function fakeSessions(): FakeSessions {
  const runs = new Map<string, { summary: RunSummary; events: RunFeedEvent[]; waiting: Set<() => void> }>()
  const requests: RunRequest[] = []
  const resumed: { id: string; input: RunInput }[] = []
  const steered: { id: string; line: InboxLine }[] = []
  const stopped: { id: string; force: boolean; by?: By }[] = []
  const noted: { id: string; act: RunAct }[] = []
  const recorded: { id: string; facts: RunFacts }[] = []
  let next = 1
  const runOf = (id: string) => {
    const run = runs.get(id)
    if (!run) throw new Error(`No session ${id} here`)
    return run
  }
  const wake = (run: { waiting: Set<() => void> }): void => {
    for (const resolve of [...run.waiting]) resolve()
    run.waiting.clear()
  }
  const end = (id: string, status: Exclude<RunStatus, 'working'>): void => {
    const run = runOf(id)
    run.summary = { ...run.summary, status, endedAt: new Date().toISOString() }
    wake(run)
  }
  const resume = (id: string, input: RunInput): void => {
    const run = runOf(id)
    resumed.push({ id, input })
    const { endedAt: _, ...rest } = run.summary
    run.summary = { ...rest, status: 'working' }
  }
  return {
    requests,
    resumed,
    steered,
    stopped,
    noted,
    recorded,
    check: async () => ({ problems: [], warnings: [] }),
    async start(request) {
      requests.push(request)
      const id = `run-${next++}`
      const summary: RunSummary = { id, status: 'working', startedAt: new Date().toISOString(), prompt: request.prompt, ...(request.project !== undefined ? { project: request.project.id } : {}) }
      runs.set(id, { summary, events: [], waiting: new Set() })
      return { id }
    },
    async steer({ id }, line) {
      if (runOf(id).summary.status === 'working') steered.push({ id, line })
      else if (line.kind === 'message') resume(id, { text: line.text, ...byField(line.by) })
      else if (line.kind === 'answer') resume(id, { answer: line.answer, ...byField(line.by) })
    },
    async stop({ id }, opts) {
      stopped.push({ id, force: opts?.force ?? false, ...byField(opts?.by) })
      end(id, 'stopped')
    },
    async note({ id }, act) {
      noted.push({ id, act })
    },
    async delete({ id }) {
      if (runOf(id).summary.status === 'working') throw new Error('that session is still going; stop it before deleting it')
      runs.delete(id)
    },
    async record({ id }, facts) {
      recorded.push({ id, facts })
    },
    async list(project, wanted = {}) {
      return [...runs.values()]
        .reverse()
        .map(run => run.summary)
        .filter(summary => summary.project === project?.id && (!wanted.ids || wanted.ids.includes(summary.id)) && (wanted.since === undefined || summary.startedAt >= wanted.since))
    },
    async *events({ id }: RunRef, signal: AbortSignal) {
      const run = runOf(id)
      let read = 0
      for (;;) {
        while (read < run.events.length) yield run.events[read++]!
        if (run.summary.status !== 'working' || signal.aborted) return
        await new Promise<void>(resolve => {
          run.waiting.add(resolve)
          signal.addEventListener('abort', () => resolve(), { once: true })
        })
      }
    },
    kept: async () => undefined,
    emit(id, event) {
      const run = runOf(id)
      run.events.push(event)
      wake(run)
    },
    end,
  }
}
