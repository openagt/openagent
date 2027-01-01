import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import type { UiSessionPagesProps } from '@openagt/ui/module/sessions'
import { fakeHost, renderWithHost } from '@openagt/ui/module/testing'
import { NO_SESSION_STARTED } from '../../../../ui/dashboard/lib/started-from.js'

// The whole transport, stubbed at its one seam, as the shell's own test stubs it: every read by its name.
const answers = vi.hoisted(() => new Map<string, (...args: unknown[]) => unknown>())
vi.mock('../../../../ui/dashboard/lib/rpc.js', () => ({
  rpc: (name: string) => async (...args: unknown[]) => answers.get(name)?.(...args) ?? null,
  heard: () => {},
  heardSoFar: () => 0,
  knowModuleReads: () => {},
  isUnreachable: () => false,
  untilReached: (call: () => unknown) => call(),
  UNREACHABLE_SAID: '',
}))
// A session's page, as itself unless a test stands in for it: the stand-in gets what the page is given.
const sessionView = vi.hoisted(() => ({ standIn: null as null | ((props: never) => unknown) }))
vi.mock('./SessionView.js', async importOriginal => {
  const real = await importOriginal<typeof import('./SessionView.js')>()
  return { SessionView: (props: Parameters<typeof real.SessionView>[0]) => (sessionView.standIn ? sessionView.standIn(props as never) : <real.SessionView {...props} />) }
})

const { SessionPages } = await import('./SessionPages.js')

const PROJECT = { id: 'app', path: '/work/app', name: 'app', addedAt: '2026-01-01T00:00:00.000Z' }
/** The calls of this package's own server part, by their address. */
const SESSIONS = encodeURIComponent('@openagt/sessions')
const SESSION = { id: 'r1', status: 'done', startedAt: '2026-07-19T16:05:44.756Z', updatedAt: '2026-07-19T16:06:21.000Z', intent: 'tidy up' }

const given = (over: Partial<UiSessionPagesProps> = {}): UiSessionPagesProps => ({
  projectId: PROJECT.id,
  sessionId: SESSION.id,
  project: PROJECT,
  projectName: PROJECT.name,
  projects: [PROJECT],
  started: NO_SESSION_STARTED,
  asked: 0,
  onStarted: vi.fn(),
  onContinued: vi.fn(),
  onDeleted: vi.fn(),
  onShown: vi.fn(),
  onNew: vi.fn(),
  newHref: '/app/new',
  onBack: vi.fn(),
  ...over,
})
const show = (props: UiSessionPagesProps) => renderWithHost(<SessionPages {...props} />, fakeHost('@openagt/sessions'))
const started = (id: string) => ({ ...NO_SESSION_STARTED, tick: 1, id, projectId: PROJECT.id, intent: 'fix the flaky login test', at: Date.now() })

beforeEach(() => {
  answers.clear()
  for (const list of ['docs', 'files']) answers.set(`${SESSIONS}/${list}`, () => ({ ok: true, output: [] }))
  answers.set('onProjects', () => [PROJECT])
  answers.set(`${SESSIONS}/agents`, () => ({ ok: true, output: [] }))
  answers.set(`${SESSIONS}/naming`, () => ({ ok: true, output: true }))
  answers.set('onPreferences', () => ({}))
})
afterEach(() => {
  cleanup()
  sessionView.standIn = null
})

test('a session just started holds its name’s place in the header, and shows the name once a read has it, which the shell is told', async () => {
  let session: unknown = null
  answers.set(`${SESSIONS}/session`, () => ({ ok: true, output: session }))
  const props = given({ sessionId: 'r2', started: started('r2') })
  show(props)
  expect(await screen.findByTestId('title-placeholder')).toBeTruthy()
  expect(props.onShown).toHaveBeenLastCalledWith({ projectId: 'app', sessionId: 'r2', label: undefined, listed: false, gone: false })
  session = { ...SESSION, id: 'r2', status: 'running', startedAt: new Date().toISOString(), title: 'Fix flaky login test' }
  await waitFor(() => expect(document.querySelector('[title="Fix flaky login test"]')).toBeTruthy(), { timeout: 5000 })
  expect(screen.queryByTestId('title-placeholder')).toBeNull()
  expect(props.onShown).toHaveBeenLastCalledWith({ projectId: 'app', sessionId: 'r2', label: 'Fix flaky login test', listed: true, gone: false })
})

test('a session no read has is gone, with the way back to its project; one just started is not, until a read has had it', async () => {
  answers.set(`${SESSIONS}/session`, () => ({ ok: true, output: null }))
  const props = given({ started: started(SESSION.id) })
  const { rerender } = show(props)
  await waitFor(() => expect(screen.getByTestId('chat-pane')).toBeTruthy())
  await new Promise(resolve => setTimeout(resolve, 50))
  expect(screen.queryByText('No such session')).toBeNull()
  rerender(<SessionPages {...props} started={{ ...props.started, listed: true }} />)
  expect(await screen.findByText('No such session')).toBeTruthy()
  expect(props.onShown).toHaveBeenLastCalledWith({ projectId: 'app', sessionId: SESSION.id, label: undefined, listed: false, gone: true })
  const back = screen.getByRole('link', { name: 'Back to the project' })
  expect(back.getAttribute('href')).toBe('/app/new')
  fireEvent.click(back)
  expect(props.onNew).toHaveBeenCalledWith('app')
})

test('a file picked while an ended session’s continuation went keeps its Context once it lands', async () => {
  answers.set(`${SESSIONS}/session`, () => ({ ok: true, output: SESSION }))
  sessionView.standIn = ({ contextSet, onContinued }: { contextSet: { context: Set<string>; add: (path: string) => void }; onContinued: (intent: string) => void }) => (
    <div>
      <p>Context: {[...contextSet.context].join(', ')}</p>
      <button onClick={() => contextSet.add('README.md')}>pick README.md</button>
      <button onClick={() => onContinued('go on')}>the continuation lands</button>
    </div>
  )
  const props = given()
  const { rerender } = show(props)
  fireEvent.click(await screen.findByRole('button', { name: 'pick README.md' }))
  fireEvent.click(screen.getByRole('button', { name: 'the continuation lands' }))
  expect(props.onContinued).toHaveBeenCalledWith('app', SESSION.id, 'go on')
  rerender(<SessionPages {...props} started={{ ...started(SESSION.id), tick: 0 }} />)
  expect(screen.getByText('Context: README.md')).toBeTruthy()
})
