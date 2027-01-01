import { expect, test, vi } from 'vitest'

const start = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => ({ ok: true as const, sessionId: 'r1' })))
vi.mock('./parts/server.js', async importOriginal => ({ ...(await importOriginal<object>()), projectSessions: { start } }))

const { default: definition } = await import('./index.js')

test('a session the dashboard starts on a branch of its own works in one; any other works where the project’s settings say', async () => {
  const sessions = definition.hooks['ui.sessions']!
  await sessions.start('p1', { prompt: 'work the queue', title: 'Queue', ownBranch: true })
  expect(start).toHaveBeenLastCalledWith('p1', { prompt: 'work the queue', title: 'Queue', options: { 'git-branches': { worksIn: 'branch' } } })
  await sessions.start('p1', { prompt: 'tidy up' })
  expect(start).toHaveBeenLastCalledWith('p1', { prompt: 'tidy up' })
})
