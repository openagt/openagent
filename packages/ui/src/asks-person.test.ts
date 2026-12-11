import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { RunEvent } from '@openagt/hooks'
import { personAsked } from './asks-person.js'

/** A turn that ended on `text`, its agent idle on a command in the background. */
const endedOn = (text: string): RunEvent[] => [
  { kind: 'driver', event: { type: 'start', prompt: 'Move the usage limit to a plugin' } },
  { kind: 'driver', event: { type: 'text', text }, at: '2026-12-11T00:59:49.088Z' },
  { kind: 'driver', event: { type: 'background', tasks: [{ id: 'bj1fl4cdw', since: '2026-12-11T00:54:51.842Z', description: 'until grep -q "@openagt/ui:" $f; do sleep 3; done' }] } },
]

test("a summary that reports an approval it lacked asks the person nothing: the run is the agent's, at work", () => {
  const summary = [
    'I opened PR #2720: https://github.com/openagt/openagent/pull/2720. The usage limit is now an experimental plugin, `@openagt/usage-limit`.',
    '**Tests:** `pnpm build` and `pnpm typecheck` pass.',
    "My logs and the PR draft are still in the session's scratch folder: deleting them needed approval nobody could give here. They go when the session's checkout is removed.",
  ].join('\n\n')
  assert.equal(personAsked(endedOn(summary)), undefined)
})

test('what the run needs is the sentence that asks, wherever the message says it', () => {
  assert.deepEqual(personAsked(endedOn("**The PR isn't open yet: the fork needs one approval from you.** GitHub refuses the push to it.")), {
    needed: "The PR isn't open yet: the fork needs one approval from you.",
    at: '2026-12-11T00:59:49.088Z',
  })
  const asksLast = 'I opened PR #2720. **Tests:** all pass.\n\n- One thing before it lands: the release waits for your approval.'
  assert.equal(personAsked(endedOn(asksLast))?.needed, 'One thing before it lands: the release waits for your approval.')
  assert.equal(personAsked(endedOn('The push waits. Approve the GitHub App on the fork, in its settings.'))?.needed, 'Approve the GitHub App on the fork, in its settings.')
  assert.equal(personAsked(endedOn('Last step: approve the deploy in the Actions tab.'))?.needed, 'Last step: approve the deploy in the Actions tab.')
})
