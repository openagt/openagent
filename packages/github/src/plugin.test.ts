import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { createHooks, defineModule, type HandlerError, type ProjectRef } from '@openagt/hooks'
import { memoryStore } from '@openagt/hooks/testing'
import { agentsAssigned, type GithubPlugin } from './plugin.js'

// Who works on an issue, as the plugins on in its project say (`issueAssignedAgents`).

const P1: ProjectRef = { id: 'p1', name: 'One', dir: '/projects/one' }
const P2: ProjectRef = { id: 'p2', name: 'Two', dir: '/projects/two' }

const messages = (errors: HandlerError[]): string[] => errors.map(error => `${error.module} ${error.hook}: ${(error.error as Error).message}`)

test('the agents assigned to an issue are what every plugin on in the project says: an issue once, in any case, its agents each once; one that throws names nobody and is told (#3003)', async () => {
  const errors: HandlerError[] = []
  const issue = 'https://github.com/o/r/issues/7'
  const hooks = createHooks(
    [
      { module: defineModule<GithubPlugin>({ name: 'tickets', plugin: { scope: 'project' }, hooks: {}, github: { issueAssignedAgents: async ({ project }) => [{ issue, agents: [`run-${project.id}`, 'agent-fix'] }, { issue: 'https://github.com/o/r/issues/8', agents: [] }] } }) },
      { module: defineModule<GithubPlugin>({ name: 'board', hooks: {}, github: { issueAssignedAgents: async () => [{ issue: issue.toUpperCase(), agents: ['agent-fix', 'run-b'] }] } }) },
      {
        module: defineModule<GithubPlugin>({
          name: 'broken',
          hooks: {},
          github: {
            async issueAssignedAgents() {
              throw new Error('the tracker is down')
            },
          },
        }),
      },
    ],
    { store: memoryStore(), onError: error => errors.push(error) },
  )
  assert.deepEqual(await agentsAssigned(hooks, P1), [{ issue: issue.toUpperCase(), agents: ['agent-fix', 'run-b'] }], 'tickets is off in the project: only the core module names its assigned agents')
  await hooks.setEnabled('tickets', true, P1)
  assert.deepEqual(await agentsAssigned(hooks, P1), [{ issue, agents: ['run-p1', 'agent-fix', 'run-b'] }], 'an issue nobody works on is left out')
  assert.deepEqual(await agentsAssigned(hooks, P2), [{ issue: issue.toUpperCase(), agents: ['agent-fix', 'run-b'] }])
  assert.deepEqual(messages(errors), Array(3).fill('broken github.issueAssignedAgents: the tracker is down'))
})
