import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { FOR_RESTART } from '@openagt/agent-driver'
import { fakeSession } from '../testing.js'
import { runPipeline, type Step } from './pipeline.js'

// The session pipeline: the steps that prepare, the agent's turns, the steps that finish, and what a
// failure, a stop or a finishing step that throws does to the rest.

const step = (name: string, run: Step['run'] = () => {}): Step => ({ name, run })

test('the steps run in the order given, the turns set the outcome, and the finishing steps read it', async () => {
  const done: string[] = []
  const ctx = fakeSession()
  const result = await runPipeline(
    {
      work: [
        step('worktree', ctx => {
          done.push('worktree')
          ctx.workspace = '/work/session-1'
        }),
        step('link', ctx => void done.push(`skills into ${ctx.workspace}`)),
        step('turns', ctx => {
          done.push('turns')
          ctx.outcome = { status: 'waiting', question: 'Ship it?' }
        }),
      ],
      finish: [
        step('record', ctx => void done.push(`record ${ctx.outcome?.status}`)),
      ],
    },
    ctx,
  )
  assert.deepEqual(done, ['worktree', 'skills into /work/session-1', 'turns', 'record waiting'])
  assert.deepEqual(result, { outcome: { status: 'waiting', question: 'Ship it?' }, errors: [] })
})

test('turns that set no outcome leave the session done', async () => {
  const result = await runPipeline({ work: [step('turns')], finish: [] }, fakeSession())
  assert.deepEqual(result.outcome, { status: 'done' })
})

test('a step that prepares and throws fails the session: the rest of the preparing and the turns are skipped, and every finishing step runs', async () => {
  const done: string[] = []
  const result = await runPipeline(
    {
      work: [
        step('clone', () => {
          throw new Error('the repository is gone')
        }),
        step('worktree', () => void done.push('worktree')),
        step('turns', () => void done.push('turns')),
      ],
      finish: [
        step('record', ctx => void done.push(`record ${ctx.outcome?.status}`)),
        step('reclaim', () => void done.push('reclaim')),
      ],
    },
    fakeSession(),
  )
  assert.deepEqual(done, ['record failed', 'reclaim'])
  assert.deepEqual(result.outcome, { status: 'failed', error: 'clone: the repository is gone' })
  assert.equal(result.errors.length, 1)
  assert.equal(result.errors[0]?.step.name, 'clone')
})

test('a stop asked before a step starts stops the session there, and the finishing steps still run', async () => {
  const stop = new AbortController()
  const done: string[] = []
  const result = await runPipeline(
    {
      work: [
        step('worktree', () => {
          done.push('worktree')
          stop.abort()
        }),
        step('turns', () => void done.push('turns')),
      ],
      finish: [
        step('reclaim', ctx => void done.push(`reclaim ${ctx.outcome?.status}`)),
      ],
    },
    fakeSession({ signal: stop.signal }),
  )
  assert.deepEqual(done, ['worktree', 'reclaim stopped'])
  assert.deepEqual(result.outcome, { status: 'stopped' })
})

test('a stop for an OpenAgent restart pauses the session instead: the finishing steps read it paused', async () => {
  const stop = new AbortController()
  const done: string[] = []
  const result = await runPipeline(
    {
      work: [
        step('worktree', () => void stop.abort(FOR_RESTART)),
        step('turns', () => void done.push('turns')),
      ],
      finish: [
        step('reclaim', ctx => void done.push(`reclaim ${ctx.outcome?.status}`)),
      ],
    },
    fakeSession({ signal: stop.signal }),
  )
  assert.deepEqual(done, ['reclaim paused'])
  assert.deepEqual(result.outcome, { status: 'paused' })
})

test('a finishing step that throws is told in the errors, the next ones still run, and the outcome stays', async () => {
  const done: string[] = []
  const result = await runPipeline(
    {
      work: [
        step('turns'),
      ],
      finish: [
        step('pull request', () => {
          throw new Error('GitHub did not answer')
        }),
        step('reclaim', () => void done.push('reclaim')),
        step('notify', () => void done.push('notify')),
      ],
    },
    fakeSession(),
  )
  assert.deepEqual(done, ['reclaim', 'notify'])
  assert.deepEqual(result.outcome, { status: 'done' })
  assert.deepEqual(
    result.errors.map(({ step, error }) => [step.name, (error as Error).message]),
    [['pull request', 'GitHub did not answer']],
  )
})

test("what a step tells the agent is its plugin's, by its package; another step's is OpenAgent's own", async () => {
  const tells = (text: string, plugin?: string): Step => ({ ...step('tell', ctx => void ctx.context.push({ text })), ...(plugin !== undefined ? { plugin } : {}) })
  const ctx = fakeSession()
  await runPipeline({ work: [tells('Your repos are here.'), tells('A person answers.', '@openagt/ask')], finish: [] }, ctx)
  assert.deepEqual(ctx.context, [{ text: 'Your repos are here.' }, { text: 'A person answers.', plugin: '@openagt/ask' }])
})
