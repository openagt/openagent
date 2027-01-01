import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { createPlugins, defineModule, type PluginError, type ProjectRef } from '@openagt/plugins'
import { memoryStore } from '@openagt/local-data/testing'
import { tellPullRequestMerged } from './merged.js'
import type { GithubPlugin } from './plugin.js'

// A pull request merged, told to the plugins on in its project (`GithubPlugin`).

const P1: ProjectRef = { id: 'p1', name: 'One', dir: '/projects/one' }

const messages = (errors: PluginError[]): string[] => errors.map(error => `${error.module} ${error.call}: ${(error.error as Error).message}`)

test('a pull request merged is told to every plugin on in its project that closes something then, in order; one that throws closed nothing and is told (#3003)', async () => {
  const errors: PluginError[] = []
  const told: string[] = []
  const plugins = createPlugins(
    [
      {
        module: defineModule<GithubPlugin>({
          name: 'tickets',
          plugin: { scope: 'project' },
          github: { pullRequestMerged: async ({ project, pullRequest, openedBy }) => (told.push(`tickets ${project.id} #${pullRequest.number}`), (await openedBy('session-1')) ? ['a.md'] : []) },
        }),
      },
      {
        module: defineModule<GithubPlugin>({
          name: 'broken',
          github: {
            async pullRequestMerged() {
              throw new Error('the disk is full')
            },
          },
        }),
      },
      { module: defineModule<GithubPlugin>({ name: 'board', github: { pullRequestMerged: async ({ pullRequest }) => (told.push(`board ${pullRequest.url}`), ['card 7']) } }) },
    ],
    { store: memoryStore(), onError: error => errors.push(error) },
  )
  const pullRequest = { number: 7, url: 'https://github.com/o/r/pull/7' }
  const openedBy = async (session: string) => session === 'session-1'
  assert.deepEqual(await tellPullRequestMerged(plugins, { project: P1, pullRequest, openedBy }), ['card 7'], 'tickets is off in the project')
  await plugins.setEnabled('tickets', true, P1)
  assert.deepEqual(await tellPullRequestMerged(plugins, { project: P1, pullRequest, openedBy }), ['a.md', 'card 7'])
  assert.deepEqual(told, ['board https://github.com/o/r/pull/7', 'tickets p1 #7', 'board https://github.com/o/r/pull/7'])
  assert.deepEqual(messages(errors), Array(2).fill('broken github.pullRequestMerged: the disk is full'))
})
