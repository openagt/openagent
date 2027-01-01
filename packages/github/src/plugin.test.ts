import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { createPlugins, defineModule, type PluginError, type ProjectRef } from '@openagt/plugins'
import { memoryStore } from '@openagt/local-data/testing'
import { sessionsAssigned, type GithubPlugin } from './plugin.js'

// Who works on an issue, as the plugins on in its project say (`issueAssignedSessions`).

const P1: ProjectRef = { id: 'p1', name: 'One', dir: '/projects/one' }
const P2: ProjectRef = { id: 'p2', name: 'Two', dir: '/projects/two' }

const messages = (errors: PluginError[]): string[] => errors.map(error => `${error.module} ${error.call}: ${(error.error as Error).message}`)

test('the agents assigned to an issue are what every plugin on in the project says: an issue once, in any case, its agents each once; one that throws names nobody and is told (#3003)', async () => {
  const errors: PluginError[] = []
  const issue = 'https://github.com/o/r/issues/7'
  const plugins = createPlugins(
    [
      { module: defineModule<GithubPlugin>({ name: 'tickets', plugin: { scope: 'project' }, github: { issueAssignedSessions: async ({ project }) => [{ issue, agents: [`session-${project.id}`, 'agent-fix'] }, { issue: 'https://github.com/o/r/issues/8', agents: [] }] } }) },
      { module: defineModule<GithubPlugin>({ name: 'board', github: { issueAssignedSessions: async () => [{ issue: issue.toUpperCase(), agents: ['agent-fix', 'session-b'] }] } }) },
      {
        module: defineModule<GithubPlugin>({
          name: 'broken',
          github: {
            async issueAssignedSessions() {
              throw new Error('the tracker is down')
            },
          },
        }),
      },
    ],
    { store: memoryStore(), onError: error => errors.push(error) },
  )
  assert.deepEqual(await sessionsAssigned(plugins, P1), [{ issue: issue.toUpperCase(), agents: ['agent-fix', 'session-b'] }], 'tickets is off in the project: only the module with no switch names its assigned agents')
  await plugins.setEnabled('tickets', true, P1)
  assert.deepEqual(await sessionsAssigned(plugins, P1), [{ issue, agents: ['session-p1', 'agent-fix', 'session-b'] }], 'an issue nobody works on is left out')
  assert.deepEqual(await sessionsAssigned(plugins, P2), [{ issue: issue.toUpperCase(), agents: ['agent-fix', 'session-b'] }])
  assert.deepEqual(messages(errors), Array(3).fill('broken github.issueAssignedSessions: the tracker is down'))
})
