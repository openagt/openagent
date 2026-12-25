import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { ScrollArea } from '@openagt/util-ui-elements'
import { hoverTooltip, openMenu } from '@openagt/util-ui-elements/testing'
import { projectLabels } from '@openagt/hooks'
import type { AgentMeta, ListedSession, SessionsRead, WaitingItem } from '@openagt/ui/module'

// The sidebar's list of sessions, given the sessions the shell read (`useSessions`) and where the
// person is. What the shell asks the daemon is faked at its own calls.
const onAgent = vi.hoisted(() => vi.fn((_projectId: string, _agentId: string) => Promise.resolve([])))
const onSessionMenu = vi.hoisted(() => vi.fn(async (_projectId: string, _agentId: string) => ({ session: { workspace: '/w', sessionId: 'abc', sessionLink: 'https://claude.ai/code/abc' }, resumeCommand: 'claude --resume abc', ownFolder: true })))
vi.mock('../../ui/dashboard/rpc/reads.js', async original => ({ ...(await original<object>()), onAgent, onSessionMenu }))
// The hosts beside this computer each project's modules bring (`run.host`): Claude Code on the web in p1.
const onRunHosts = vi.hoisted(() => vi.fn(async (projectId: string) => (projectId === 'p1' ? [{ id: 'web', label: 'Claude Code on the web' }] : [])))
vi.mock('../../ui/dashboard/rpc/projects.js', async original => ({ ...(await original<object>()), onRunHosts }))
const onPerson = vi.hoisted(() => vi.fn(async () => ({ name: 'Ada Lovelace' }) as { name: string; email?: string; avatar?: string }))
vi.mock('../../ui/dashboard/rpc/person.js', async original => ({ ...(await original<object>()), onPerson }))
// The person's preferences: the order of the list, what a row shows, the pins.
const preferences = vi.hoisted(() => ({ current: {} as Record<string, unknown> }))
const updatePreferences = vi.hoisted(() => vi.fn())
const pinRun = vi.hoisted(() => vi.fn())
vi.mock('../../ui/dashboard/lib/preferences.js', async original => ({ ...(await original<object>()), usePreferences: () => preferences.current, usePreferencesLoaded: () => true, updatePreferences, pinRun }))
// The coding agents as each says itself: its name and its mark; and whether this computer names its runs.
const LOGO = '<svg viewBox="0 0 1 1"><path d="M0 0h1v1z"/></svg>'
const namesRuns = vi.hoisted(() => ({ current: true }))
vi.mock('../../ui/dashboard/rpc/agents.js', () => ({
  onCodingAgents: async () => [
    { id: 'claude-code', label: 'Claude Code', logo: LOGO, models: { models: [{ id: 'opus', name: 'Opus 5.5' }] } },
    { id: 'codex', label: 'Codex', logo: LOGO, models: { models: [] } },
  ],
  onNamesRuns: async () => namesRuns.current,
}))
const sendDeleteAgent = vi.hoisted(() => vi.fn(async () => ({ ok: true as const })))
vi.mock('../../ui/dashboard/rpc/control.js', async original => ({ ...(await original<object>()), sendDeleteAgent }))

const { ModuleHostContext, forgetRemembered } = await import('@openagt/ui/module')
const { ProjectLabelsContext, SessionsContext, WaitingContext, fakeHost } = await import('@openagt/ui/module/testing')
const { SidebarLog } = await import('./SidebarLog.js')

/** The git host's accounts behind the people of the rows. */
const onPeople = vi.fn(async (_projectId: string, _emails: string[]) => [] as { email: string; login: string; avatar?: string }[])
const host = fakeHost('@openagt/logs', { people: onPeople })

afterEach(() => {
  cleanup()
  forgetRemembered()
  localStorage.clear()
  namesRuns.current = true
  preferences.current = {}
  updatePreferences.mockReset()
})

type Starting = SessionsRead['starting']

/** The list as the shell draws it: the sessions of the project `scope` (`agents`), or every project's (`recentAgents`), with what waits on the person. */
function List({
  projectId = null,
  scope = null,
  agents = [],
  recentAgents,
  selectedAgentId = null,
  waiting = [],
  starting = null,
  state = 'fresh',
  onOpen = () => {},
  onDeleted = () => {},
  readTo = () => {},
}: {
  projectId?: string | null
  scope?: string | null
  agents?: AgentMeta[]
  recentAgents?: ListedSession[]
  selectedAgentId?: string | null
  waiting?: WaitingItem[]
  starting?: Starting
  state?: SessionsRead['state']
  onOpen?: (projectId: string, agentId: string) => void
  onDeleted?: (projectId: string, agentId: string) => void
  readTo?: (count: number) => void
}) {
  const sessions = scope === null ? (recentAgents ?? []) : agents.map(one => (one.under ? { projectId: 'session', projectName: '', agent: one } : { projectId: scope, projectName: scope, agent: one }))
  return (
    <ModuleHostContext.Provider value={{ ...host, openAgent: onOpen, agentHref: (inProject, id) => `/${inProject}/${id}` }}>
      <WaitingContext.Provider value={{ items: waiting, state: 'fresh', all: { items: waiting, whole: [] } }}>
        <SessionsContext.Provider value={{ projectId: scope, sessions, state, reach: Infinity, readTo, deleted: onDeleted, starting, open: projectId !== null && selectedAgentId !== null ? { projectId, agentId: selectedAgentId } : null }}>
          <ScrollArea>
            <SidebarLog />
          </ScrollArea>
        </SessionsContext.Provider>
      </WaitingContext.Provider>
    </ModuleHostContext.Provider>
  )
}

/** A run, prompted once, as it started, unless said otherwise. */
function agent(over: Partial<AgentMeta> = {}): AgentMeta {
  const startedAt = over.startedAt ?? '2026-07-19T16:05:44.756Z'
  return {
    status: 'running',
    id: 'run-1',
    startedAt,
    promptedAt: startedAt,
    updatedAt: '2026-07-19T16:06:21.000Z',
    intent: "replace 'Hello, world!' with 'Welcome!'",
    ...over,
  }
}

/** What waits on the person for runs of p1. */
const waitingOn = (...items: (Pick<WaitingItem, 'words' | 'detail' | 'mark'> & { run: string })[]): WaitingItem[] =>
  items.map(({ run, ...said }) => ({ projectId: 'p1', projectName: 'p1', kind: 'waiting' as const, module: 'some', scope: 'run' as const, id: `${said.mark}:${run}`, title: run, run, ...said }) as WaitingItem)

/** The names of a part's rows, in order. */
const namesIn = (part: string) => [...document.querySelectorAll(`[data-rail-part="${part}"] ul a`)].map(row => row.getAttribute('aria-label')!.split(' · ')[0])

describe('what waits on the person', () => {
  test('a session that waits stays in its place in the Log, listed once, its mark and its words what it needs, in its colour: there is no "Waiting on human" part', () => {
    const agents = [
      agent({ id: 'cart', title: 'Make the cart', status: 'done', startedAt: '2026-07-19T16:03:00.000Z' }),
      agent({ id: 'colour', title: 'Pick a colour', status: 'waiting', startedAt: '2026-07-19T16:02:00.000Z' }),
      agent({ id: 'fix', title: 'Fix the cart', status: 'done', startedAt: '2026-07-19T16:01:00.000Z' }),
    ]
    preferences.current = { recentsGroup: 'none' }
    render(<List projectId="p1" scope="p1" agents={agents} selectedAgentId="colour" waiting={waitingOn({ run: 'colour', words: 'Needs answer', detail: 'Blue or green?', mark: 'question' }, { run: 'fix', words: 'Needs merge', detail: '#5', mark: 'pull-request' })} />)
    expect(namesIn('log')).toEqual(['Make the cart', 'Pick a colour', 'Fix the cart'])
    expect(screen.queryByText('Waiting on human')).toBeNull()
    const mark = (words: string) => screen.getByLabelText(words).closest('[aria-label]')!
    const colour = (words: string) => mark(words).querySelector('svg')!.getAttribute('class')
    expect(mark('Needs answer').getAttribute('data-state')).toBe('waiting')
    expect(colour('Needs answer')).toContain('text-warning')
    expect(mark('Needs merge').getAttribute('data-state')).toBe('unlanded')
    expect(colour('Needs merge')).toContain('text-success')
    expect(screen.getByRole('link', { name: /^Pick a colour · Needs answer/ }).getAttribute('aria-current')).toBe('page')
  })

  test('cut by state, what waits on the person stands first, under "Waiting": a question, and the pull request to merge of a done session (#3159)', () => {
    const agents = [agent({ id: 'a', title: 'Asks', status: 'waiting' }), agent({ id: 'b', title: 'Works' }), agent({ id: 'c', title: 'Ended', status: 'done' }), agent({ id: 'd', title: 'To merge', status: 'done' })]
    preferences.current = { recentsGroup: 'state' }
    render(<List projectId="p1" scope="p1" agents={agents} waiting={waitingOn({ run: 'd', words: 'Needs merge', detail: '#5', mark: 'pull-request' })} />)
    expect([...document.querySelectorAll('[data-rail-part="log"] li[role="presentation"]')].map(line => line.textContent)).toEqual(['Waiting', 'Working', 'Done'])
    expect(namesIn('log')).toEqual(['To merge', 'Asks', 'Works', 'Ended'])
  })

  test('pointed at, it says what it needs and what that is about', async () => {
    render(<List projectId="p1" scope="p1" agents={[agent({ title: 'Pick a colour', status: 'waiting', startedAt: new Date().toISOString() })]} waiting={waitingOn({ run: 'run-1', words: 'Needs answer', detail: 'Blue or green?', mark: 'question' })} />)
    const tip = await hoverTooltip(screen.getByRole('link', { name: /^Pick a colour/ }))
    expect(tip.querySelector('[data-card="state"]')!.textContent).toBe('Needs answer · just now')
    expect(tip.querySelector('[data-card="need"]')!.textContent).toBe('Blue or green?')
  })
})

describe('a row', () => {
  test('a failed run\'s mark is the failed hexagon, still', () => {
    const { container } = render(<List projectId="p1" scope="p1" agents={[agent({ status: 'failed' })]} selectedAgentId={null} />)
    expect(screen.getByLabelText('failed').getAttribute('data-state')).toBe('failed')
    expect(container.querySelector('.motion-safe\\:animate-pulse, .motion-safe\\:animate-around')).toBeNull()
  })

  test('a working run reads as working and animates', () => {
    // One line: the circle says what the row used to print as a word, and the row's name says it too.
    const { container } = render(<List projectId="p1" scope="p1" agents={[agent()]} selectedAgentId={null} />)
    expect(screen.getByLabelText('working')).toBeTruthy()
    expect(screen.getByRole('link', { name: /· working ·/ })).toBeTruthy()
    expect(screen.getByLabelText('working').getAttribute('data-state')).toBe('working')
    expect(container.querySelector('.motion-safe\\:animate-around')).toBeTruthy()
  })

  test('a row is its mark, its name and its age until more is asked for: no person, no logo, no project, and its name still says them', async () => {
    render(<List projectId="p1" scope="p1" agents={[agent({ status: 'done', driver: 'codex', person: 'ada@x.dev' }), agent({ id: 'r2', status: 'done', driver: 'claude-code', person: 'rom@y.dev' })]} selectedAgentId={null} />)
    expect(screen.queryByLabelText('Codex')).toBeNull()
    expect(screen.queryByRole('img', { name: 'ada@x.dev' })).toBeNull()
    await waitFor(() => expect(screen.getAllByRole('link', { name: /· done ·/ }).map(row => row.getAttribute('aria-label'))).toEqual([expect.stringMatching(/ada@x\.dev · Codex/), expect.stringMatching(/rom@y\.dev · Claude Code/)]))
  })

  test('asked for from the menu beside "Log", a row shows which coding agent ran it, and whose run it is; with both, the logo rides on the picture', async () => {
    const agents = [agent({ status: 'done', driver: 'codex', person: 'ada@x.dev', model: 'gpt-5' })]
    preferences.current = { recentsAgent: true }
    render(<List projectId="p1" scope="p1" agents={agents} selectedAgentId={null} />)
    expect((await screen.findByLabelText('Codex · gpt-5')).closest('.rounded-full')).toBeNull()
    expect(screen.queryByRole('img', { name: 'ada@x.dev' })).toBeNull()
    cleanup()
    preferences.current = { recentsAgent: true, recentsPerson: true }
    render(<List projectId="p1" scope="p1" agents={agents} selectedAgentId={null} />)
    const person = screen.getByRole('img', { name: 'ada@x.dev' })
    // One mark for the two: the logo on a small disc at the picture's corner.
    expect(person.parentElement!.contains(await screen.findByLabelText('Codex · gpt-5'))).toBe(true)
    expect(screen.getByLabelText('Codex · gpt-5').parentElement!.className).toContain('absolute')
  })

  test('a row ends with how long ago its run started, in a word', () => {
    const startedAt = new Date(Date.now() - 12 * 60_000 - 5_000).toISOString()
    render(<List projectId="p1" scope="p1" agents={[agent({ title: 'Login page', startedAt })]} selectedAgentId={null} />)
    expect(screen.getByRole('link', { name: /^Login page/ }).textContent).toBe('Login page12m')
  })

  test('a named run reads by its name, not by the words the person typed', () => {
    render(<List projectId="p1" scope="p1" agents={[agent({ title: 'Welcome message' })]} selectedAgentId={null} />)
    expect(screen.getByText('Welcome message')).toBeTruthy()
    expect(screen.queryByText("replace 'Hello, world!' with 'Welcome!'")).toBeNull()
  })

  test('a run that ended on its question reads as needing an answer, its mark in the waiting colour', () => {
    // It asked and waits for the answer: its mark is a working run's in another colour.
    const { container } = render(
      <List projectId="p1" scope="p1" agents={[agent({ status: 'waiting' })]} selectedAgentId={null} />,
    )
    expect(screen.getByLabelText('needs answer')).toBeTruthy()
    expect(screen.queryByLabelText('working')).toBeNull()
    expect(container.querySelector('svg.text-warning')).toBeTruthy()
    expect(container.querySelector('svg.text-info')).toBeNull()
    expect(screen.getByLabelText('needs answer').getAttribute('data-state')).toBe('waiting')
  })

  test('a running run whose agent ended its turn, idle on commands in the background, reads as in the background for so long: not working, nor needing an answer', () => {
    // Read to the minute: 19 whole minutes before the minute it is.
    const since = new Date(Math.floor(Date.now() / 60_000) * 60_000 - 19 * 60_000).toISOString()
    const { container } = render(
      <List projectId="p1" scope="p1" agents={[agent({ status: 'running', backgroundSince: since })]} selectedAgentId={null} />,
    )
    expect(screen.getByLabelText('in background · 19m').getAttribute('data-state')).toBe('idle')
    expect(screen.queryByLabelText('working')).toBeNull()
    expect(screen.queryByLabelText('needs answer')).toBeNull()
    expect(container.querySelector('.motion-safe\\:animate-pulse')).toBeNull()
  })

  test('an ended run the daemon marks saving reads as saving… (#1455)', () => {
    const { container } = render(
      <List projectId="p1" scope="p1" agents={[agent({ status: 'done', saving: true })]} selectedAgentId={null} />,
    )
    expect(screen.getByLabelText('saving…')).toBeTruthy()
    expect(screen.queryByLabelText('done')).toBeNull()
    expect(container.querySelector('.motion-safe\\:animate-around')).toBeTruthy()
  })

  test('an ended run without the mark reads as plain done (#1455)', () => {
    render(<List projectId="p1" scope="p1" agents={[agent({ status: 'done' })]} selectedAgentId={null} />)
    expect(screen.queryByLabelText('saving…')).toBeNull()
    expect(screen.getByLabelText('done')).toBeTruthy()
  })

  test('is a link to its page: a plain click goes there in place, a Ctrl+click is the browser\'s, for a new tab', () => {
    const onOpen = vi.fn()
    render(<List projectId="p1" scope="p1" agents={[agent({ status: 'done' })]} onOpen={onOpen} />)
    const row = screen.getByRole('link', { name: /Welcome/ })
    expect(row.getAttribute('href')).toBe('/p1/run-1')
    expect(fireEvent.click(row, { ctrlKey: true })).toBe(true)
    expect(onOpen).not.toHaveBeenCalled()
    expect(fireEvent.click(row)).toBe(false)
    expect(onOpen.mock.calls).toEqual([['p1', 'run-1']])
  })
})

describe('the row of a session just started', () => {
  const started = { projectId: 'p1', agentId: 'run-2', intent: 'add dark mode', projectName: 'alpha', open: true }
  const standIn = () => document.querySelector<HTMLElement>('[data-stand-in]')!

  test('reads as the run’s own row will: working, the project and "just now" where every project shows, the name on its way, not dimmed, marked as the page it opened', () => {
    const { rerender } = render(<List starting={started} />)
    // The run's own row will carry a name seconds from now, so this one holds the place: printing
    // the prompt here is what made the rail flicker, the prompt swapped for the name a beat later.
    expect(standIn().querySelector('.rail-title')!.textContent).toBe('')
    expect(standIn().textContent).toBe('now')
    expect(standIn().querySelector('.rail-title .animate-pulse')).toBeTruthy()
    expect(standIn().getAttribute('aria-label')).toBe('Naming this session · working · alpha · just now')
    expect(standIn().className).not.toContain('opacity-70')
    expect(standIn().classList.contains('bg-foreground/8')).toBe(true)
    expect(screen.queryByText('No sessions yet.')).toBeNull()
    // With one project picked, the time alone, as a real row there.
    rerender(<List projectId="p1" scope="p1" starting={{ ...started, open: false }} />)
    expect(standIn().getAttribute('aria-label')).toBe('Naming this session · working · just now')
    expect(standIn().classList.contains('bg-foreground/8')).toBe(false)
  })

  test('with naming turned off it prints the prompt: no name is coming to replace it', async () => {
    namesRuns.current = false
    render(<List projectId="p1" scope="p1" starting={started} />)
    await waitFor(() => expect(standIn().querySelector('.rail-title')!.textContent).toBe('add dark mode'))
    expect(standIn().querySelector('.rail-title .animate-pulse')).toBeNull()
  })

  test("holds the mark's place, with no one in it yet, and a press opens its page", () => {
    preferences.current = { recentsPerson: true }
    const onOpen = vi.fn()
    render(<List projectId="p1" scope="p1" agents={[agent({ id: 'a', status: 'done', person: 'ada@x.dev' })]} starting={started} onOpen={onOpen} />)
    expect(standIn().querySelector('[aria-hidden="true"][class*="size-5"].rounded-full')).toBeTruthy()
    fireEvent.click(standIn())
    expect(onOpen).toHaveBeenCalledWith('p1', 'run-2')
  })
})

describe('the marks of a row', () => {
  test('the marks of a row stand in one order: where it runs, its pull requests and the work it left, its age, then who and which agent', async () => {
    preferences.current = { recentsAgent: true }
    const main = agent({ id: 'main', status: 'done', target: 'web', driver: 'codex', pr: { number: 3, url: 'u' }, prState: 'open' })
    render(<List projectId="p1" scope="p1" agents={[main]} waiting={waitingOn({ run: 'main', words: 'Needs push', detail: '1 commit', mark: 'branch' })} selectedAgentId={null} />)
    const row = (await screen.findByLabelText('Runs on Claude Code on the web')).closest('a')!
    expect([...row.querySelectorAll('[aria-label]')].map(mark => mark.getAttribute('aria-label'))).toEqual(['Needs push', 'Runs on Claude Code on the web', 'PR #3 open', 'Needs push · 1 commit', 'Codex'])
    // Where it runs, the request and the work stand in one box with the age, set to its right, 4 from the age's word.
    const box = screen.getByLabelText('PR #3 open').parentElement!
    expect(box).toBe(screen.getByLabelText('Runs on Claude Code on the web').parentElement)
    expect(box.className.split(' ')).toEqual(expect.arrayContaining(['justify-end', 'gap-1', 'min-w-7']))
    expect(box.lastElementChild!.textContent).toMatch(/^\d+[a-z]$/)
  })

  test('a run another computer started says whose it is; this daemon\'s own does not (#1067, #1648)', () => {
    const rows = [
      { projectId: 'p', projectName: 'gemstack', agent: agent({ id: 'theirs', host: 'rom-thinkpad-x280', otherHost: true }) },
      { projectId: 'p', projectName: 'gemstack', agent: agent({ id: 'mine', host: 'this-mac' }) },
    ]
    render(<List recentAgents={rows} selectedAgentId={null} />)
    expect(screen.getByLabelText('Started on rom-thinkpad-x280')).toBeTruthy()
    expect(screen.queryByLabelText('Started on this-mac')).toBeNull()
  })

  test('work that never left the machine is the mark of what waits on its run, in gray, where a pull request would be: a branch for commits, a file for files left uncommitted', async () => {
    const agents = [agent({ id: 'waits', status: 'done', driver: 'claude-code' }), agent({ id: 'one', status: 'done' }), agent({ id: 'left', status: 'done' }), agent({ id: 'none', status: 'done' })]
    const waiting = waitingOn(
      { run: 'waits', words: 'Needs push', detail: '2 commits', mark: 'branch' },
      { run: 'one', words: 'Needs push', detail: '1 commit', mark: 'branch' },
      { run: 'left', words: 'Needs commit', detail: '1 file', mark: 'changes' },
    )
    render(<List projectId="p1" scope="p1" agents={agents} waiting={waiting} selectedAgentId={null} />)
    const glyph = screen.getByLabelText('Needs push · 2 commits').querySelector('svg')!.getAttribute('class')
    expect(glyph).toContain('lucide-git-branch')
    expect(glyph).toContain('text-muted-foreground')
    expect(screen.getByLabelText('Needs push · 1 commit')).toBeTruthy()
    expect(screen.getAllByLabelText(/^Needs push · /, { selector: '[role="img"]' })).toHaveLength(2)
    expect(screen.getByLabelText('Needs commit · 1 file').querySelector('svg')!.getAttribute('class')).toContain('lucide-file-pen')
    // The row's own sentence says it too.
    expect(screen.getByLabelText('Needs push · 2 commits').closest('a')!.getAttribute('aria-label')).toContain('Needs push · 2 commits')
  })

  test('a run\'s pull request is a glyph before its age, its shape and colour by how it stands', async () => {
    const agents = [
      agent({ id: 'open', status: 'done', driver: 'claude-code', pr: { number: 12, url: 'u' }, prState: 'open' }),
      agent({ id: 'draft', status: 'done', pr: { number: 13, url: 'u' }, prState: 'draft' }),
      agent({ id: 'merged', status: 'done', pr: { number: 14, url: 'u' }, prState: 'merged' }),
      agent({ id: 'closed', status: 'done', pr: { number: 15, url: 'u' }, prState: 'closed' }),
      agent({ id: 'unread', status: 'done', pr: { number: 16, url: 'u' } }),
      agent({ id: 'none', status: 'done' }),
    ]
    render(<List projectId="p1" scope="p1" agents={agents} selectedAgentId={null} />)
    const glyph = (label: string) => `${screen.getByLabelText(label).querySelector('svg')!.getAttribute('class')} ${screen.getByLabelText(label).querySelector('[data-pr]')!.className}`
    expect(glyph('PR #12 open')).toContain('lucide-git-pull-request')
    expect(glyph('PR #12 open')).toContain('text-success')
    expect(glyph('PR #13 draft')).toContain('lucide-git-pull-request-draft')
    expect(glyph('PR #14 merged')).toContain('lucide-git-merge')
    expect(glyph('PR #14 merged')).toContain('text-merged')
    expect(glyph('PR #15 closed')).toContain('lucide-git-pull-request-closed')
    expect(glyph('PR #15 closed')).toContain('text-danger')
    // Every one is done; the mark of the one merged is another than that of one closed.
    const mark = (pr: string) => screen.getByLabelText(pr).closest('a')!.querySelector('[data-state]')!.getAttribute('data-state')
    expect([mark('PR #14 merged'), mark('PR #15 closed')]).toEqual(['landed', 'done'])
    // A request whose state is not known has no mark, which would read as one more state; its number stays in the row's sentence.
    expect(screen.getAllByLabelText(/^PR #/)).toHaveLength(4)
    expect(screen.getByRole('link', { name: /PR #16$/ })).toBeTruthy()
    expect(screen.getByLabelText('PR #12 open').closest('a')!.getAttribute('aria-label')).toContain('PR #12 open')
  })

  test('a run with several pull requests: those that stand alike are one glyph with their count at its corner, those that differ stand side by side', () => {
    const earlierPrs = [{ number: 7, url: 'a', state: 'merged' as const }, { number: 8, url: 'b', state: 'merged' as const }, { number: 9, url: 'c', state: 'open' as const }]
    render(<List projectId="p1" scope="p1" agents={[agent({ status: 'done', earlierPrs, pr: { number: 9, url: 'c' }, prState: 'open' })]} selectedAgentId={null} />)
    // The request it has now is among the earlier ones too: said once.
    const marks = screen.getByLabelText('PRs #7 merged, #8 merged, #9 open')
    expect([...marks.querySelectorAll('[data-pr]')].map(mark => [mark.getAttribute('data-pr'), mark.textContent])).toEqual([['merged', '2'], ['open', '']])
  })

  // On the Overview the rail pools every project's sessions; a row names its project and jumps in.
  test('on the Overview it lists cross-project recents and selecting one jumps into its project', () => {
    let picked: [string, string] | null = null
    const recentAgents = [
      { projectId: 'proj-a', projectName: 'alpha', agent: agent({ id: 'r-a', intent: 'fix login' }) },
      { projectId: 'proj-b', projectName: 'beta', agent: agent({ id: 'r-b', status: 'done', intent: 'add tests' }) },
    ]
    render(
      <List
        projectId={null}
        recentAgents={recentAgents}
        onOpen={(pid, rid) => (picked = [pid, rid])}
        selectedAgentId={null}
       
      />,
    )
    expect(screen.getByText('fix login')).toBeTruthy()
    // Which project a row belongs to is in the row's own name now, not printed under it.
    expect(screen.getByRole('link', { name: /fix login · working · alpha/ })).toBeTruthy()
    fireEvent.click(screen.getByText('add tests'))
    expect(picked).toEqual(['proj-b', 'r-b'])
  })

  test('with none it says so, once the list is read', () => {
    const { rerender } = render(<List state="unknown" />)
    expect(screen.queryByText('No sessions yet.')).toBeNull()
    rerender(<List />)
    expect(screen.getByText('No sessions yet.')).toBeTruthy()
  })
})

describe('whose run a row is', () => {
  afterEach(() => {
    forgetRemembered()
    localStorage.clear()
    onPeople.mockReset()
    onPeople.mockResolvedValue([])
  })

  const ada = { email: 'ada@x.dev', login: 'ada', avatar: 'https://avatars.githubusercontent.com/u/1' }
  const row = (name: RegExp) => screen.getByRole('link', { name })
  // The person asked for it, from the menu beside "Log".
  beforeEach(() => {
    preferences.current = { recentsPerson: true, recentsAgent: true }
  })

  test("two letters at first, the person's picture once the git host said, the agent's logo on it", async () => {
    onPeople.mockResolvedValue([ada])
    render(
      <List
        projectId="p1"
        scope="p1"
        agents={[agent({ id: 'r1', title: 'Hers', person: 'ada@x.dev', driver: 'codex' }), agent({ id: 'r2', title: 'His', person: 'rom@y.dev' })]}
        selectedAgentId={null}
       
      />,
    )
    // The letters are there from the row's first frame: nothing moves when the picture lands.
    expect(within(row(/^Hers/)).getByText('AD')).toBeTruthy()
    await waitFor(() => expect(row(/^Hers/).querySelector('img')?.getAttribute('src')).toBe(ada.avatar))
    const mark = within(row(/^Hers/)).getByRole('img', { name: 'ada@x.dev · ada' })
    expect(mark.compareDocumentPosition(within(row(/^Hers/)).getByLabelText('Codex')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // The host knows nobody for this email: the letters stay, and the mark says the email.
    expect(row(/^His/).querySelector('img')).toBeNull()
    expect(within(row(/^His/)).getByRole('img', { name: 'rom@y.dev' }).textContent).toBe('RO')
    // The row's own sentence says it too.
    expect(row(/^Hers/).getAttribute('aria-label')).toContain('ada@x.dev · ada')
  })

  test("your own run where no git host answers, a session with no project say: your own picture, as the sidebar's foot shows it", async () => {
    onPerson.mockResolvedValue({ name: 'Ada Lovelace', email: 'ada@x.dev', avatar: 'https://avatars.githubusercontent.com/u/9' })
    try {
      render(<List projectId="session" scope="session" agents={[agent({ id: 'r1', title: 'Hi five', person: 'Ada@x.dev' }), agent({ id: 'r2', title: 'His', person: 'rom@y.dev' })]} selectedAgentId={null} />)
      await waitFor(() => expect(row(/^Hi five/).querySelector('img')?.getAttribute('src')).toBe('https://avatars.githubusercontent.com/u/9'))
      expect(row(/^His/).querySelector('img')).toBeNull()
      // Until the picture lands, the letters are your name's, as the foot has them, not your email's.
      expect(within(row(/^Hi five/)).getByRole('img', { name: /Ada@x\.dev/ }).textContent).toBe('AL')
    } finally {
      onPerson.mockResolvedValue({ name: 'Ada Lovelace' })
    }
  })

  test("a session with no project shows its person as a project's git host knows them on another row: one person, one picture down the list", async () => {
    onPeople.mockImplementation(async projectId => (projectId === 'p1' ? [ada] : []))
    const recent = (projectId: string, id: string, person: string) => ({ projectId, projectName: projectId, agent: agent({ id, title: `${projectId} ${id}`, person }) })
    render(<List recentAgents={[recent('p1', 'r1', 'ada@x.dev'), recent('session', 'r2', 'Ada@x.dev'), recent('session', 'r3', 'rom@y.dev')]} selectedAgentId={null} />)
    await waitFor(() => expect(row(/^p1 r1/).querySelector('img')?.getAttribute('src')).toBe(ada.avatar))
    await waitFor(() => expect(row(/^session r2/).querySelector('img')?.getAttribute('src')).toBe(ada.avatar))
    // Nobody's host knows this one: the letters stay.
    expect(row(/^session r3/).querySelector('img')).toBeNull()
  })

  test("a session with no project, listed under a project it has a copy of, shows its person as that project's git host knows them", async () => {
    onPeople.mockImplementation(async projectId => (projectId === 'p1' ? [ada] : []))
    render(<List projectId="p1" scope="p1" agents={[agent({ id: 'r1', title: 'Hers', person: 'ada@x.dev', under: [{ id: 'p1', name: 'p1' }] })]} selectedAgentId={null} />)
    await waitFor(() => expect(row(/^Hers/).querySelector('img')?.getAttribute('src')).toBe(ada.avatar))
    expect(onPeople.mock.calls.map(([projectId]) => projectId)).toEqual(['p1'])
  })

  test("a run the scheduler started on its own shows the scheduler's clock, not the computer's person: it says the command and the coding agent's account", () => {
    render(<List projectId="p1" scope="p1" agents={[agent({ id: 'r1', title: 'Ticket sync', person: 'ada@x.dev', scheduled: 'update-tickets', codingAccount: 'Suleiman' }), agent({ id: 'r2', title: 'Triage', person: 'ada@x.dev', scheduled: 'triage' })]} selectedAgentId={null} />)
    const mark = within(row(/^Ticket sync/)).getByRole('img', { name: 'Scheduler · /update-tickets · Suleiman' })
    expect(mark.querySelector('svg')).toBeTruthy()
    expect(within(row(/^Ticket sync/)).queryByText('AD')).toBeNull()
    expect(row(/^Ticket sync/).getAttribute('aria-label')).toContain('Scheduler · /update-tickets · Suleiman')
    expect(within(row(/^Triage/)).getByRole('img', { name: 'Scheduler · /triage' })).toBeTruthy()
    expect(onPeople).not.toHaveBeenCalled()
  })

  test('a run that names nobody has no mark', () => {
    render(<List projectId="p1" scope="p1" agents={[agent({ title: 'Very old' })]} selectedAgentId={null} />)
    expect(row(/^Very old/).querySelector('[class*="rounded-full"][class*="size-3.5"]')).toBeNull()
    expect(onPeople).not.toHaveBeenCalled()
  })

  test("the rail of every project asks each project of its own people, once, whatever is polled; a project's picture is not another's", async () => {
    onPeople.mockImplementation(async projectId => (projectId === 'p1' ? [ada] : []))
    const recent = (projectId: string, id: string, person: string) => ({ projectId, projectName: projectId, agent: agent({ id, title: `${projectId} ${id}`, person }) })
    const rail = (recentAgents: ReturnType<typeof recent>[]) => <List recentAgents={recentAgents} selectedAgentId={null} />
    const { rerender } = render(rail([recent('p1', 'r1', 'ada@x.dev'), recent('p1', 'r2', 'ada@x.dev'), recent('p2', 'r3', 'ada@x.dev'), recent('p2', 'r4', 'rom@y.dev')]))
    await waitFor(() => expect(row(/^p1 r1/).querySelector('img')).toBeTruthy())
    expect(row(/^p1 r2/).querySelector('img')).toBeTruthy()
    expect(row(/^p2 r3/).querySelector('img')).toBeNull()
    expect(onPeople.mock.calls.map(([projectId, emails]) => [projectId, emails])).toEqual([
      ['p1', ['ada@x.dev']],
      ['p2', ['ada@x.dev', 'rom@y.dev']],
    ])
    // The list read again, with the same people, in a new order.
    rerender(rail([recent('p2', 'r4', 'rom@y.dev'), recent('p2', 'r3', 'ada@x.dev'), recent('p1', 'r2', 'ada@x.dev'), recent('p1', 'r1', 'ada@x.dev')]))
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(onPeople).toHaveBeenCalledTimes(2)
  })

  test("a row of the picked project's list on a page of no project still asks that project", async () => {
    onPeople.mockResolvedValue([ada])
    render(<List projectId={null} scope="p1" agents={[agent({ title: 'Hers', person: 'ada@x.dev' }), agent({ id: 'r2', title: 'His', person: 'rom@y.dev' })]} selectedAgentId={null} />)
    await waitFor(() => expect(row(/^Hers/).querySelector('img')).toBeTruthy())
    expect(onPeople).toHaveBeenCalledWith('p1', ['ada@x.dev', 'rom@y.dev'])
  })
})

describe('runs on another host (#1263, #2394)', () => {
  test("a run on a host beside this computer's carries the host's mark, named as its project's module names it, and still names its agent", async () => {
    render(
      <List
        projectId="p1" scope="p1"
        agents={[agent({ status: 'running', target: 'web', driver: 'claude-code' }), agent({ id: 'r2', status: 'done', driver: 'codex' })]}
        selectedAgentId={null}
       
      />,
    )
    expect(await screen.findByLabelText('Runs on Claude Code on the web')).toBeTruthy()
    // Where it runs is the host, not the agent: it is Claude Code.
    expect(screen.getByRole('link', { name: /· working ·/ }).getAttribute('aria-label')).toMatch(/Claude Code · runs on Claude Code on the web/)
    // At work over there for as long as its record says so.
    expect(screen.getByLabelText('working')).toBeTruthy()
  })

  test("a host its project's modules no longer bring is still another host", async () => {
    render(<List projectId="p2" scope="p2" agents={[agent({ status: 'done', target: 'web', driver: 'claude-code' })]} selectedAgentId={null} />)
    expect(await screen.findByLabelText('Runs on another host')).toBeTruthy()
    expect(screen.getByLabelText('done')).toBeTruthy()
  })

  test('a run on this computer gets no host mark', () => {
    render(<List projectId="p1" scope="p1" agents={[agent({ status: 'done', driver: 'claude-code' })]} selectedAgentId={null} />)
    expect(screen.getByLabelText('done')).toBeTruthy()
    expect(screen.queryByLabelText(/^Runs on /)).toBeNull()
  })
})

describe('a row pointed at', () => {
  test('pointed at, a row says all of it beside itself: its whole name and how it stands, a chip per thing known of where it is, and at the foot who started it and what ran it', async () => {
    const long = 'refactor the queue promotion sweep so drains claim tickets through lock files'
    const recentAgents = [{ projectId: 'p1', projectName: 'shop', agent: agent({ status: 'done', intent: long, driver: 'codex', model: 'gpt-5', effort: 'xhigh', base: 'next', person: 'ada@x.dev', pr: { number: 5, url: 'https://x/pull/5' }, prState: 'open' }) }]
    render(<List recentAgents={recentAgents} waiting={waitingOn({ run: 'run-1', words: 'Needs push', detail: '2 commits', mark: 'branch' })} selectedAgentId={null} />)
    const tip = await hoverTooltip(screen.getByRole('link', { name: new RegExp(`^${long}`) }))
    expect(tip.querySelector('[data-card="name"]')!.textContent).toBe(long)
    expect(tip.querySelector('[data-card="state"]')!.textContent).toMatch(/^Needs push · /)
    // No table of labels: what is known of where the run is, a chip each, the branch with its project.
    expect(within(tip).getAllByRole('listitem').map(chip => chip.getAttribute('aria-label'))).toEqual(['Project: shop · next', 'PR: #5 · Open', 'Work: Needs push · 2 commits'])
    // The foot: the person by name over their address, and the model by its maker's logo with how hard it thought, the coding agent's name not written.
    const foot = tip.querySelector('[data-card="foot"]')!
    expect(foot.textContent).toBe('ADadaada@x.devgpt-5· Extra high')
    expect(within(foot as HTMLElement).getByRole('img', { name: 'Codex · gpt-5 · Extra high' })).toBeTruthy()
    expect(tip.textContent).not.toContain('Codex')
    // One width for every row.
    expect(tip.className).toContain('w-75')
  })

  test('a row with nothing but its name says its state and when it started, and has no foot', async () => {
    render(<List projectId="p1" scope="p1" agents={[agent({ title: 'Plain', status: 'failed', startedAt: new Date().toISOString() })]} selectedAgentId={null} />)
    const tip = await hoverTooltip(screen.getByRole('link', { name: /^Plain/ }))
    expect(tip.querySelector('[data-card="state"]')!.textContent).toBe('Failed · just now')
    expect(within(tip).queryAllByRole('listitem')).toEqual([])
    expect(tip.querySelector('[data-card="foot"]')).toBeNull()
  })

  test("a run whose record names no model shows its coding agent's logo alone, named for a reader", async () => {
    render(<List projectId="p1" scope="p1" agents={[agent({ title: 'Plain', status: 'done', driver: 'claude-code' })]} selectedAgentId={null} />)
    const tip = await hoverTooltip(screen.getByRole('link', { name: /^Plain/ }))
    const foot = tip.querySelector('[data-card="foot"]') as HTMLElement
    expect(within(foot).getByRole('img', { name: 'Claude Code' })).toBeTruthy()
    expect(foot.textContent).toBe('')
  })
})

describe('the rows by project (#1513)', () => {
  test('two projects with the same name: the Overview\'s rows say which folder each is in', () => {
    const work = { id: 'shop-1', path: '/home/me/work/shop', addedAt: '2026-01-01T00:00:00.000Z', name: 'shop' }
    const clients = { id: 'shop-2', path: '/home/me/clients/shop', addedAt: '2026-01-01T00:00:00.000Z', name: 'shop' }
    const projects = [work, clients]
    const recentAgents = [
      { projectId: 'shop-2', projectName: 'shop', agent: agent({ id: 'b1', status: 'done', intent: 'second' }) },
      { projectId: 'shop-1', projectName: 'shop', agent: agent({ id: 'a1', status: 'done', intent: 'first' }) },
    ]
    render(
      <ProjectLabelsContext.Provider value={projectLabels(projects)}>
        <List recentAgents={recentAgents} selectedAgentId={null} />
      </ProjectLabelsContext.Provider>,
    )
    expect(screen.getByRole('link', { name: /^second/ }).getAttribute('aria-label')).toContain('clients/shop')
  })

  test('with all projects showing, the row of the agent on screen is the highlighted one', () => {
    const recentAgents = [
      { projectId: 'p1', projectName: 'alpha', agent: agent({ id: 'a1', status: 'done', intent: 'first' }) },
      { projectId: 'p2', projectName: 'beta', agent: agent({ id: 'b1', status: 'done', intent: 'second' }) },
    ]
    render(<List projectId="p2" recentAgents={recentAgents} selectedAgentId="b1" />)
    expect(screen.getByText('second').closest('a')?.classList.contains('bg-foreground/8')).toBe(true)
    expect(screen.getByText('first').closest('a')?.classList.contains('bg-foreground/8')).toBe(false)
  })
})

describe('a log read ahead', () => {
  afterEach(() => {
    onAgent.mockClear()
    forgetRemembered()
  })

  test('the pointer reaching an ended agent\'s row reads its log before any click, once', () => {
    render(<List projectId="p1" scope="p1" agents={[agent({ status: 'done' })]} selectedAgentId={null} />)
    const row = screen.getByText("replace 'Hello, world!' with 'Welcome!'").closest('a')!
    expect(onAgent).not.toHaveBeenCalled()
    fireEvent.pointerEnter(row)
    fireEvent.pointerEnter(row)
    expect(onAgent.mock.calls).toEqual([['p1', 'run-1']])
  })

  test('the keyboard reaching the row reads it too', () => {
    render(<List projectId="p1" scope="p1" agents={[agent({ status: 'failed' })]} selectedAgentId={null} />)
    fireEvent.focus(screen.getByText("replace 'Hello, world!' with 'Welcome!'").closest('a')!)
    expect(onAgent.mock.calls).toEqual([['p1', 'run-1']])
  })

  test('a working agent\'s row reads nothing: its page shows the live feed, not a saved log', () => {
    render(<List projectId="p1" scope="p1" agents={[agent()]} selectedAgentId={null} />)
    fireEvent.pointerEnter(screen.getByText("replace 'Hello, world!' with 'Welcome!'").closest('a')!)
    expect(onAgent).not.toHaveBeenCalled()
  })

  test('with every project shown, a row reads the log in its own project', () => {
    const recent = { projectId: 'p2', projectName: 'other', agent: agent({ status: 'done' }) }
    render(<List recentAgents={[recent]} selectedAgentId={null} />)
    fireEvent.pointerEnter(screen.getByText("replace 'Hello, world!' with 'Welcome!'").closest('a')!)
    expect(onAgent.mock.calls).toEqual([['p2', 'run-1']])
  })
})

describe('the order and the cut of the list', () => {
  test('the list is in the order picked beside "Log": by the last prompt, in one list, unless picked otherwise', async () => {
    const agents = [
      // The server lists a run that holds a checkout first: an old one just answered.
      agent({ id: 'old', status: 'waiting', startedAt: '2026-10-18T10:00:00Z', updatedAt: '2026-10-20T09:00:00Z', title: 'Old question' }),
      agent({ id: 'new', status: 'done', startedAt: '2026-10-20T08:00:00Z', updatedAt: '2026-10-20T08:01:00Z', title: 'New work' }),
      // Started first of all, and prompted last.
      agent({ id: 'again', status: 'running', startedAt: '2026-10-17T08:00:00Z', promptedAt: '2026-10-20T08:30:00Z', updatedAt: '2026-10-17T08:00:00Z', title: 'Prompted again' }),
    ]
    const names = () => screen.getAllByRole('link', { name: / · / }).map(row => row.getAttribute('aria-label')!.split(' · ')[0])
    render(<List projectId="p1" scope="p1" agents={agents} selectedAgentId={null} />)
    expect(names()).toEqual(['Prompted again', 'New work', 'Old question'])
    expect(document.querySelectorAll('[data-rail-part="log"] li[role="presentation"]')).toHaveLength(0)
    cleanup()
    preferences.current = { recentsSort: 'created' }
    render(<List projectId="p1" scope="p1" agents={agents} selectedAgentId={null} />)
    expect(names()).toEqual(['New work', 'Old question', 'Prompted again'])
    cleanup()
    preferences.current = { recentsSort: 'updated' }
    render(<List projectId="p1" scope="p1" agents={agents} selectedAgentId={null} />)
    expect(names()).toEqual(['Old question', 'New work', 'Prompted again'])
    await openMenu(screen.getByRole('button', { name: 'Sort and view' }))
    // The pick is said as a radio's, checked or not, not only drawn.
    expect((await screen.findAllByRole('menuitemradio')).map(item => [item.textContent, item.getAttribute('aria-checked')])).toEqual([
      ['Last prompt', 'false'],
      ['Date created', 'false'],
      ['Last updated', 'true'],
      ['Name', 'false'],
      // One project's list has no projects to cut it by.
      ['Nothing', 'true'],
      ['State', 'false'],
      ['Day', 'false'],
    ])
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Name' }))
    expect(updatePreferences).toHaveBeenCalledWith({ recentsSort: 'name' })
  })

  test('the menu beside "Log" also picks what a row shows and what the list is cut by, each kept as the person\'s', async () => {
    const recentAgents = [{ projectId: 'p1', projectName: 'shop', agent: agent({ status: 'done' }) }]
    preferences.current = { recentsPerson: true, recentsGroup: 'project' }
    render(<List recentAgents={recentAgents} selectedAgentId={null} />)
    await openMenu(screen.getByRole('button', { name: 'Sort and view' }))
    expect((await screen.findAllByRole('menuitemcheckbox')).map(item => [item.textContent, item.getAttribute('aria-checked')])).toEqual([['Who started it', 'true'], ['Coding agent', 'false']])
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Coding agent' }))
    expect(updatePreferences).toHaveBeenCalledWith({ recentsAgent: true })
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Who started it' }))
    expect(updatePreferences).toHaveBeenCalledWith({ recentsPerson: false })
    // Every project's list can be cut by project.
    expect(screen.getByRole('menuitemradio', { name: 'Project' }).getAttribute('aria-checked')).toBe('true')
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Day' }))
    expect(updatePreferences).toHaveBeenCalledWith({ recentsGroup: 'day' })
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Nothing' }))
    expect(updatePreferences).toHaveBeenCalledWith({ recentsGroup: 'none' })
  })

  test('cut by project, each project\'s runs stand under its line, those with no project under "No project"; cut by day, under the day they were last prompted', () => {
    // A second apart, so the two of today are in a known order whatever the hour.
    const at = (daysAgo: number, secondsAgo = 0) => new Date(Date.now() - daysAgo * 86_400_000 - secondsAgo * 1000).toISOString()
    const recentAgents = [
      { projectId: 'p1', projectName: 'shop', agent: agent({ id: 'a', status: 'done', title: 'Cart', startedAt: at(0) }) },
      { projectId: 'session', projectName: 'session', agent: agent({ id: 'b', status: 'done', title: 'Chat', startedAt: at(0, 1) }) },
      { projectId: 'p1', projectName: 'shop', agent: agent({ id: 'c', status: 'done', title: 'Login', startedAt: at(1) }) },
    ]
    const lines = () => [...document.querySelector('[data-rail-part="log"] ul')!.children].map(item => (item.getAttribute('role') === 'presentation' ? `— ${item.textContent}` : item.firstElementChild!.getAttribute('aria-label')!.split(' · ')[0]))
    // By state: what works over what is done.
    preferences.current = { recentsGroup: 'state' }
    const working = recentAgents.map(one => (one.agent.id === 'c' ? { ...one, agent: { ...one.agent, status: 'running' as const } } : one))
    render(<List recentAgents={working} selectedAgentId={null} />)
    expect(lines()).toEqual(['— Working', 'Login', '— Done', 'Cart', 'Chat'])
    cleanup()
    preferences.current = { recentsGroup: 'project' }
    render(<List recentAgents={recentAgents} selectedAgentId={null} />)
    expect(lines()).toEqual(['— shop', 'Cart', 'Login', '— No project', 'Chat'])
    cleanup()
    preferences.current = { recentsGroup: 'day' }
    render(<List recentAgents={recentAgents} selectedAgentId={null} />)
    expect(lines()).toEqual(['— Today', 'Cart', 'Chat', '— Yesterday', 'Login'])
    cleanup()
    // By name there are no days to cut by, and one project's list has no projects: one list, no line.
    preferences.current = { recentsGroup: 'day', recentsSort: 'name' }
    render(<List recentAgents={recentAgents} selectedAgentId={null} />)
    expect(lines()).toEqual(['Cart', 'Chat', 'Login'])
  })

  test('a session with no project that has a copy of a project stands under that project, in each one\'s group, and opens on its own page', () => {
    const at = (secondsAgo: number) => new Date(Date.now() - secondsAgo * 1000).toISOString()
    const under = [{ id: 'p1', name: 'shop' }, { id: 'p2', name: 'blog' }]
    const recentAgents = [
      { projectId: 'p1', projectName: 'shop', agent: agent({ id: 'a', status: 'done', title: 'Cart', startedAt: at(0) }) },
      { projectId: 'session', projectName: 'session', agent: agent({ id: 'b', status: 'done', title: 'Both apps', startedAt: at(1), under }) },
      { projectId: 'p2', projectName: 'blog', agent: agent({ id: 'c', status: 'done', title: 'Post', startedAt: at(2) }) },
    ]
    const lines = () => [...document.querySelector('[data-rail-part="log"] ul')!.children].map(item => (item.getAttribute('role') === 'presentation' ? `— ${item.textContent}` : item.firstElementChild!.getAttribute('aria-label')!.split(' · ')[0]))
    preferences.current = { recentsGroup: 'project' }
    render(<List recentAgents={recentAgents} selectedAgentId={null} />)
    expect(lines()).toEqual(['— shop', 'Cart', 'Both apps', '— blog', 'Both apps', 'Post'])
    expect(screen.getAllByRole('link', { name: /^Both apps/ }).map(link => link.getAttribute('href'))).toEqual(['/session/b', '/session/b'])
    cleanup()
    // One project's list: the session is listed there, and opens as the sessions' own.
    const onOpen = vi.fn()
    preferences.current = {}
    render(<List projectId="p1" scope="p1" agents={[agent({ id: 'b', status: 'done', title: 'Both apps', startedAt: at(1), under })]} selectedAgentId={null} onOpen={onOpen} />)
    const link = screen.getByRole('link', { name: /^Both apps/ })
    expect(link.getAttribute('href')).toBe('/session/b')
    fireEvent.click(link)
    expect(onOpen).toHaveBeenCalledWith('session', 'b')
  })
})

describe("a session's menu on its row, and its pin (#2997)", () => {
  const cart = agent({ id: 'a', status: 'done', title: 'Cart' })
  const login = agent({ id: 'b', status: 'done', title: 'Login', startedAt: '2026-07-19T15:00:00.000Z' })
  const rail = (over: Partial<Parameters<typeof List>[0]> = {}) => (
    <List projectId="p1" scope="p1" agents={[cart, login]} selectedAgentId={null} {...over} />
  )
  const dots = (name: string) => screen.getByRole('button', { name: `${name}, session actions` })
  const items = () => screen.getAllByRole('menuitem').map(item => item.textContent!.trim())

  test("the ⋯ opens the session's menu, as its page's top bar has it, and does not open the session", async () => {
    const onOpen = vi.fn()
    render(rail({ onOpen }))
    fireEvent.click(dots('Cart'))
    await screen.findByText('Copy resume command')
    expect(onSessionMenu).toHaveBeenCalledWith('p1', 'a')
    expect(items()).toEqual(['Pin', 'Copy link', "Open session's folder", 'Open in editor', 'Open session (abc)', 'Copy resume commandabc', 'Delete session…'])
    expect(dots('Cart').getAttribute('aria-expanded')).toBe('true')
    expect(dots('Login').getAttribute('aria-expanded')).toBe('false')
    expect(onOpen).not.toHaveBeenCalled()
  })

  test('a right-click on the row opens it too, in place of the browser\'s', async () => {
    render(rail())
    // `false`: the browser's own menu is held back.
    expect(fireEvent.contextMenu(screen.getByRole('link', { name: /^Login/ }), { clientX: 20, clientY: 30 })).toBe(false)
    fireEvent.click(await screen.findByText('Pin'))
    expect(pinRun).toHaveBeenCalledWith('b', true)
  })

  test('the pinned ones stand under "Pinned", over the Log and not in it, in the order they were pinned; one that is gone is not listed', () => {
    render(rail())
    expect(document.querySelector('[data-rail-part="pinned"]')).toBeNull()
    cleanup()
    preferences.current = { pinnedRuns: ['b', 'gone'] }
    render(rail())
    expect([namesIn('pinned'), namesIn('log')]).toEqual([['Login'], ['Cart']])
    expect(document.querySelector('[data-rail-part="pinned"]')!.nextElementSibling!.getAttribute('data-rail-part')).toBe('log')
    cleanup()
    preferences.current = { pinnedRuns: ['b', 'a'] }
    render(rail())
    expect([namesIn('pinned'), namesIn('log')]).toEqual([['Login', 'Cart'], []])
  })

  test('a pinned one that waits on the person stays under "Pinned", its mark saying what it needs', () => {
    preferences.current = { pinnedRuns: ['a', 'b'] }
    render(rail({ waiting: waitingOn({ run: 'b', words: 'Needs answer', detail: 'Which one?', mark: 'question' }) }))
    expect([namesIn('pinned'), namesIn('log')]).toEqual([['Cart', 'Login'], []])
    expect(screen.getByRole('link', { name: /^Login · Needs answer/ })).toBeTruthy()
    expect(screen.getByText('No other sessions.')).toBeTruthy()
  })

  test('cut by project, a pinned session listed under two projects is pinned once', () => {
    preferences.current = { pinnedRuns: ['a'], recentsGroup: 'project' }
    const both = { ...cart, under: [{ id: 'p1', name: 'shop' }, { id: 'p2', name: 'blog' }] }
    render(rail({ scope: null, recentAgents: [{ projectId: 'session', projectName: '', agent: both }] }))
    expect([namesIn('pinned'), namesIn('log')]).toEqual([['Cart'], []])
  })

  test('deleted from its row, once confirmed, the shell is told which', async () => {
    preferences.current = { pinnedRuns: ['a', 'b'] }
    const onDeleted = vi.fn()
    render(rail({ onDeleted }))
    fireEvent.click(dots('Login'))
    fireEvent.click(await screen.findByText('Delete session…'))
    expect(onDeleted).not.toHaveBeenCalled()
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(onDeleted).toHaveBeenCalledWith('p1', 'b'))
    expect(sendDeleteAgent).toHaveBeenCalledWith('p1', 'b')
  })

  test("deleting one that worked in the project's folder says its changes stay there, not that a branch does (#2963)", async () => {
    const inFolder = { ...login, options: { 'git-branches': { worksIn: 'folder' as const } } }
    render(rail({ agents: [cart, inFolder] }))
    fireEvent.click(dots('Login'))
    fireEvent.click(await screen.findByText('Delete session…'))
    expect(await screen.findByText('What it changed in the project’s folder stays there.', { exact: false })).toBeTruthy()
    expect(screen.queryByText('Its branch and any pull request stay in git.', { exact: false })).toBeNull()
  })

  test('the menu holds its shape until what it says of the session is read, then has every item at once', async () => {
    let answer: (facts: Awaited<ReturnType<typeof onSessionMenu>>) => void = () => {}
    onSessionMenu.mockReturnValueOnce(new Promise(resolve => (answer = resolve)))
    render(rail())
    fireEvent.contextMenu(screen.getByRole('link', { name: /^Cart/ }))
    const menu = await screen.findByRole('menu')
    expect(menu.querySelectorAll('[data-slot="skeleton"]').length).toBeGreaterThan(0)
    expect(screen.queryAllByRole('menuitem')).toEqual([])
    await act(async () => answer({ session: { workspace: '/w', sessionId: 'abc', sessionLink: 'https://claude.ai/code/abc' }, resumeCommand: 'claude --resume abc', ownFolder: true }))
    await waitFor(() => expect(items()).toEqual(['Pin', 'Copy link', "Open session's folder", 'Open in editor', 'Open session (abc)', 'Copy resume commandabc', 'Delete session…']))
    expect(menu.querySelector('[data-slot="skeleton"]')).toBeNull()
  })

  test('when that cannot be read, the menu says so, promises neither folder, and a press reads it again', async () => {
    onSessionMenu.mockRejectedValueOnce(new Error('no answer'))
    render(rail())
    fireEvent.contextMenu(screen.getByRole('link', { name: /^Cart/ }))
    const again = await screen.findByText('Could not read the rest. Try again')
    expect(items()).toEqual(['Pin', 'Copy link', 'Open folder', 'Open in editor', 'Could not read the rest. Try again', 'Delete session…'])
    fireEvent.click(again)
    expect(await screen.findByText('Copy resume command')).toBeTruthy()
    expect(screen.getByText("Open session's folder")).toBeTruthy()
    expect(screen.queryByText('Could not read the rest. Try again')).toBeNull()
  })

  test('a working one is stopped from its menu, not deleted', async () => {
    render(rail({ agents: [agent({ id: 'a', title: 'Cart' })] }))
    fireEvent.click(dots('Cart'))
    expect(await screen.findByText('Stop agent')).toBeTruthy()
    expect(screen.queryByText('Delete session…')).toBeNull()
  })
})

test("scrolled past the pinned ones, the Log's label is held in place of theirs, and fades the rows under it", () => {
  preferences.current = { pinnedRuns: ['a'] }
  render(<List projectId="p1" scope="p1" agents={[agent({ id: 'a', status: 'done' }), agent({ id: 'b', status: 'done' })]} />)
  const viewport = document.querySelector<HTMLElement>('[data-slot="scroll-area-viewport"]')!
  const part = (name: string) => document.querySelector<HTMLElement>(`[data-rail-part="${name}"]`)!
  const held = () => ['pinned', 'log'].filter(name => part(name).querySelector('[data-stuck]') !== null)
  expect(held()).toEqual([])
  // jsdom lays nothing out: the parts stand where the test says, against a scroll whose top is 0.
  const place = (el: HTMLElement, top: number, bottom: number) => (el.getBoundingClientRect = () => ({ top, bottom, left: 0, right: 0, width: 0, height: bottom - top, x: 0, y: top, toJSON: () => ({}) }))
  const scrollTo = (scrollTop: number, pinned: [number, number], log: [number, number]) => {
    place(part('pinned'), ...pinned)
    place(part('log'), ...log)
    viewport.scrollTop = scrollTop
    act(() => void fireEvent.scroll(viewport))
  }
  scrollTo(220, [-20, 80], [80, 400])
  expect(held()).toEqual(['pinned'])
  scrollTo(400, [-200, -100], [-100, 220])
  expect(held()).toEqual(['log'])
  scrollTo(0, [240, 340], [340, 660])
  expect(held()).toEqual([])
})

describe('the Log a page at a time (#2980)', () => {
  /** What watches the end of the rows, in the order made: the last one is the one there now. */
  let watching: { seen: (entries: { isIntersecting: boolean }[]) => void; root: unknown; gone: boolean }[] = []
  beforeEach(() => {
    watching = []
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        own: (typeof watching)[number]
        constructor(seen: (typeof watching)[number]['seen'], { root }: { root: unknown }) {
          this.own = { seen, root, gone: false }
          watching.push(this.own)
        }
        observe() {}
        disconnect() {
          this.own.gone = true
        }
      },
    )
  })
  afterEach(() => vi.unstubAllGlobals())
  const scrollToEnd = () => act(() => watching.filter(one => !one.gone).at(-1)!.seen([{ isIntersecting: true }]))
  /** `count` runs, the newest first: `Run 0`, `Run 1`, … */
  const runs = (count: number, over: (at: number) => Partial<AgentMeta> = () => ({})) =>
    Array.from({ length: count }, (_, at) => agent({ id: `r${at}`, status: 'done', title: `Run ${at}`, startedAt: new Date(Date.UTC(2026, 6, 19) - at * 60_000).toISOString(), ...over(at) }))
  const names = () => [...document.querySelectorAll('[data-rail-part="log"] ul a')].map(row => row.getAttribute('aria-label')!.split(' · ')[0])
  const first = (count: number) => Array.from({ length: count }, (_, at) => `Run ${at}`)
  const rail = (over: Partial<Parameters<typeof List>[0]>) => (
    <List projectId="p1" scope="p1" agents={[]} selectedAgentId={null} {...over} />
  )

  test('it shows its last 25 runs, and 25 more each time its end comes into view, until all are there', () => {
    render(rail({ agents: runs(60) }))
    expect(names()).toEqual(first(25))
    expect(watching.at(-1)!.root).toBe(document.querySelector('[data-rail-part="log"]')!.closest('[data-slot="scroll-area-viewport"]'))
    scrollToEnd()
    expect(names()).toEqual(first(50))
    scrollToEnd()
    expect(names()).toEqual(first(60))
    expect(document.querySelector('[data-log-end]')).toBeNull()
    expect(watching.every(one => one.gone)).toBe(true)
  })

  test('cut into groups, the 25 are counted across them in the order shown', () => {
    preferences.current = { recentsGroup: 'state' }
    render(rail({ agents: runs(60, at => (at >= 40 ? { status: 'running' } : {})) }))
    expect(names()).toEqual([...first(60).slice(40), ...first(5)])
  })

  test('the open run past them is reached, in its place, and what the list grew to stays once another is opened', () => {
    const agents = runs(100)
    const { rerender } = render(rail({ agents, selectedAgentId: 'r40' }))
    expect(names()).toEqual(first(50))
    expect(screen.getByRole('link', { name: /^Run 40 / }).getAttribute('aria-current')).toBe('page')
    rerender(rail({ agents, selectedAgentId: 'r1' }))
    expect(names()).toEqual(first(50))
  })

  test('another project starts from its last 25 again', () => {
    const { rerender } = render(rail({ agents: runs(60) }))
    scrollToEnd()
    rerender(rail({ agents: runs(60), projectId: 'p2', scope: 'p2' }))
    expect(names()).toEqual(first(25))
  })

  test('the shell is asked for a page more than is shown, so that the next ones are there', () => {
    const pooled = (count: number) => runs(count).map(one => ({ projectId: 'p1', projectName: 'shop', agent: one }))
    const readTo = vi.fn()
    const { rerender } = render(<List recentAgents={pooled(50)} readTo={readTo} />)
    expect(readTo.mock.calls).toEqual([[50]])
    scrollToEnd()
    expect(names()).toEqual(first(50))
    expect(readTo).toHaveBeenLastCalledWith(75)
    // The ones it read next: scrolled on, they show too.
    rerender(<List recentAgents={pooled(75)} readTo={readTo} />)
    scrollToEnd()
    expect(names()).toEqual(first(75))
    // One project picked: every project's list starts over for the next time.
    rerender(<List projectId="p1" scope="p1" agents={runs(75)} readTo={readTo} />)
    expect(readTo).toHaveBeenLastCalledWith(50)
  })
})
