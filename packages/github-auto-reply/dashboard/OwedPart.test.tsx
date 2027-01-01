import { afterEach, expect, test, vi } from 'vitest'
import { cleanup, screen, waitFor } from '@testing-library/react'
import { forgetRemembered, type ModuleCallResult } from '@openagt/ui/module'
import { fakeHost, renderWithHost } from '@openagt/ui/module/testing'
import { OwedPart } from './OwedPart.js'

// What a session owes on GitHub, as a part of its Activity panel (`chat.part` at `activity`).

afterEach(() => {
  cleanup()
  forgetRemembered()
})

const hostOf = (output: unknown) => {
  const call = vi.fn(async (_projectId: string, name: string): Promise<ModuleCallResult> => (name === 'owed' ? { ok: true, output } : { ok: false, error: `no ${name} here` }))
  return { call, host: fakeHost('@openagt/github-auto-reply', { call: call as never }) }
}

test('each comment the session was handed, open or answered, linked to where it was written, with how many are open', async () => {
  const { call, host } = hostOf([
    { url: 'https://github.com/o/r/pull/1#discussion_r1', said: "@brillout on #1, src/a.ts line 3: Why? Let's remove?", handed: '2026-12-06T15:18:40.000Z', done: { at: '2026-12-06T15:19:30Z', how: 'https://github.com/o/r/pull/1#discussion_r9' } },
    { url: 'https://github.com/o/r/pull/1#issuecomment-2', said: '@brillout on #1: Apply the review skill.', handed: '2026-12-06T15:19:15.000Z' },
  ])
  renderWithHost(<OwedPart projectId="p1" sessionId="r1" working />, host)
  await waitFor(() => expect(screen.getByRole('region', { name: 'GitHub comments' })).toBeTruthy())
  expect(call).toHaveBeenCalledWith('p1', 'owed', { sessionId: 'r1' })
  expect(screen.getByRole('link', { name: '@brillout on #1: Apply the review skill.' }).getAttribute('href')).toBe('https://github.com/o/r/pull/1#issuecomment-2')
  expect(screen.getByText('open')).toBeTruthy()
  expect(screen.getByText('answered')).toBeTruthy()
  expect(screen.getByText('1 open')).toBeTruthy()
})

test('a session handed nothing draws nothing', async () => {
  const { call, host } = hostOf([])
  const { container } = renderWithHost(<OwedPart projectId="p1" sessionId="r1" working={false} />, host)
  await waitFor(() => expect(call).toHaveBeenCalled())
  expect(container.textContent).toBe('')
})
