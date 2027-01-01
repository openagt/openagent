import { afterEach, expect, test, vi } from 'vitest'
import { cleanup, waitFor } from '@testing-library/react'
import { forgetRemembered, type ModuleCallResult } from '@openagt/ui/module'
import { fakeHost, renderWithHost } from '@openagt/ui/module/testing'
import { ReadPrs } from './ReadPrs.js'

afterEach(() => {
  cleanup()
  forgetRemembered()
})

test("a session's page has its pull requests read at GitHub while it shows, also with none known yet, and nothing is drawn of it", async () => {
  const call = vi.fn(async (): Promise<ModuleCallResult> => ({ ok: true, output: [{ number: 2479, url: 'https://github.com/o/r/pull/2479', state: 'open' }] }))
  const { container } = renderWithHost(<ReadPrs projectId="p1" sessionId="2026-12-03T17-05-46-182Z" working ended={false} saving={false} />, fakeHost('@openagt/github', { call }))
  await waitFor(() => expect(call).toHaveBeenCalledWith('p1', 'sessionPrs', { sessionId: '2026-12-03T17-05-46-182Z' }))
  expect(container.querySelector('a, button, span')).toBeNull()
})
