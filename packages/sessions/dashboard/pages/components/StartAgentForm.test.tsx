import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, fireEvent, render as renderPage, renderHook, screen, waitFor, within } from '@testing-library/react'
import type { ReactElement } from 'react'
import { takesBranch } from '../../../../ui/src/client.js'
import { forgetRemembered } from '../../../../ui/dashboard/lib/use-async.js'
import { MARKDOWN_RENDER } from '../../../../ui/dashboard/test-utils.js'
import { ModulesContext, mountedOf, type MountedAction, type MountedOption } from '../../../../ui/dashboard/lib/use-modules.js'
import { keepDraft, keepDraftAttachments, keptDraft, keptDraftAttachments, takePendingDraft } from '../../../../ui/dashboard/lib/draft-handoff.js'
import { useLauncherPicks } from '../lib/launcher-picks.js'
import { resetRunHostsForTest, selectHost } from '../../../../ui/dashboard/lib/run-hosts.js'

// Everything the form reads goes through a lib module, so the mocks stop at the `rpc/` stubs: an
// unmocked one reaches for `/_rpc/<name>`, and there is no daemon behind jsdom to answer.
const onCommands = vi.hoisted(() => vi.fn())
const onStartCheck = vi.hoisted(() => vi.fn())

const onProjects = vi.hoisted(() => vi.fn(async () => [] as unknown[]))
// The hosts beside this computer the project's modules bring: none unless a test says.
const onRunHosts = vi.hoisted(() => vi.fn(async () => [] as { id: string; label: string }[]))
// Where the session would work: on a branch of its own unless a test says.
// Where a session would work: nothing to say unless a test gives it, as on a machine shared by a team; the project's folder is not offered then.
const onWorksIn = vi.hoisted(() => vi.fn(async (..._args: unknown[]): Promise<unknown> => null))
vi.mock('../../../../ui/dashboard/rpc/projects.js', () => ({ onCommands, onStartCheck, onProjects, onRunHosts, onWorksIn }))

/** What each profile starts a session with, Default's nothing unless a test says. */
const defaults = vi.hoisted(() => ({ current: {} as Record<string, object> }))
vi.mock('../../../../ui/dashboard/rpc/defaults.js', () => ({ onSessionDefaults: async (profile: string) => defaults.current[profile] ?? {} }))

// Mutable, so a test can take the Overview's setup card off; reset after each.
const prefs = vi.hoisted(() => ({ current: {} as Record<string, unknown> }))
const updatePreferences = vi.hoisted(() => vi.fn())
// Whether the saved preferences have been read: a test turns it off to see what waits for them.
const prefsLoaded = vi.hoisted(() => ({ current: true }))
vi.mock('../../../../ui/dashboard/lib/preferences.js', () => ({ usePreferences: () => prefs.current, usePreferencesLoaded: () => prefsLoaded.current, updatePreferences }))

// What the modules say needs the person: nothing unless a test says.
const onAttention = vi.hoisted(() => vi.fn(async (_projectId: string | null, _options?: object) => ({ items: [] as object[], whole: true })))
vi.mock('../../../../ui/dashboard/rpc/attention.js', () => ({ onAttention }))

const openSettings = vi.hoisted(() => vi.fn())
const openPage = vi.hoisted(() => vi.fn())
vi.mock('../../../../ui/dashboard/lib/host-services.js', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../../ui/dashboard/lib/host-services.js')>()
  return { ...actual, INERT_HOST_SERVICES: { ...actual.INERT_HOST_SERVICES, openSettings, openPage } }
})

const start = vi.hoisted(() => vi.fn())
/** An image the box holds, by the name the dashboard kept it under. */
const SHOT = vi.hoisted(() => `${'a'.repeat(64)}.png`)
// What the start says of itself beside its answer: why there is no run.
const startReset = vi.hoisted(() => vi.fn())
const startSays = vi.hoisted(() => ({ error: null as string | null }))
vi.mock('../lib/use-start-agent.js', async () => ({
  ...(await vi.importActual<typeof import('../lib/use-start-agent.js')>('../lib/use-start-agent.js')),
  useStartAgent: () => ({ busy: false, error: startSays.error, reset: startReset, start }),
}))

// The Composer is exercised by its own tests; here it hands back a typed submit, shows whether
// the form lets it submit at all, and renders the launcher's controls: the lines of the box's menu,
// as they stand in it once it is open, and what the menu button's hover says beside it.
const composerProps = vi.hoisted(() => ({ current: {} as Record<string, unknown> }))
const composerFocus = vi.hoisted(() => vi.fn())
const composerClear = vi.hoisted(() => vi.fn())
vi.mock('./Composer.js', async () => {
  const { forwardRef, useImperativeHandle } = await import('react')
  const Composer = forwardRef((props: any, ref: any) => {
    composerProps.current = props
    useImperativeHandle(ref, () => ({
      clear: composerClear,
      focus: composerFocus,
    }))
    return (
      <>
        <div data-testid="starts-at">{props.startsAt}</div>
        <div data-testid="files">{props.attached?.join(', ')}</div>
        {props.setup && (
          <section aria-label="This session" data-warn={props.setup.warn === true}>
            {props.setup.lines}
          </section>
        )}
        <div data-testid="said">{props.setup?.said}</div>
        <div data-testid="notes">{props.notes}</div>
        <button type="button" onClick={() => props.onSubmit('do the thing', { later: false, attachments: [] })}>
          submit-typed
        </button>
        <button type="button" onClick={() => props.onSubmit('what does it say?', { later: false, attachments: [SHOT] })}>
          submit-image
        </button>
      </>
    )
  })
  return { Composer }
})

/** What a module's control under the box picks for the next run, as a person's pick there would. */
const pickOptions = (options: object) => act(() => (composerProps.current.controlBox as { onChange: (options: object) => void }).onChange(options))
/** Codex and its model, as sessions' control picks them. */
const ON_CODEX = { 'agent-driver': { driver: 'codex', model: 'gpt-5' } }

/** Where the agent starts, as the row above the box says it. */
const startsAt = (): string => screen.getByTestId('starts-at').textContent ?? ''


const { StartAgentForm } = await import('./StartAgentForm.js')

// No check hook unless a test gives one: nothing to say.
beforeEach(() => {
  onStartCheck.mockResolvedValue(null)

})

afterEach(() => {
  cleanup()
  forgetRemembered()
  start.mockReset()
  composerFocus.mockReset()
  composerClear.mockReset()

  startSays.error = null
  onCommands.mockReset()
  onStartCheck.mockReset()

  openSettings.mockReset()

  updatePreferences.mockReset()
  prefs.current = {}
  prefsLoaded.current = true
  defaults.current = {}
  // The picks are the page's, which every test has anew.
  renderHook(() => useLauncherPicks('p1')).result.current[1](null)
  cleanup()

  onRunHosts.mockReset()
  onRunHosts.mockResolvedValue([])
  onAttention.mockResolvedValue({ items: [], whole: true })
  onWorksIn.mockReset()
  onWorksIn.mockResolvedValue(null)
  resetRunHostsForTest()
})

const COMMANDS = [{ name: 'work-queue', description: 'Work the agent queue' }]
const noop = () => {}

/** The menu's "When it finishes" row (the Auto level). */
const autoMenu = () => {
  const line = document.querySelector<HTMLElement>('[data-setup-line="When it finishes"]')
  if (!line) throw new Error('the menu has no "When it finishes" row')
  return line
}
/** The level the row has picked. */
const autoPick = (): string => within(autoMenu()).getAllByRole('radio').find(radio => radio.getAttribute('aria-checked') === 'true')?.textContent ?? ''
/** What the menu button's hover says with its menu shut. */
const gearSaid = (): string => screen.getByTestId('said').textContent ?? ''
/** The levels the "When it finishes" row offers. */
const publishOptions = () => within(autoMenu()).getAllByRole('radio').map(radio => radio.textContent)
/** A project with a remote on GitHub. */
const WITH_BRANCHES = { commands: [], gitHost: true, remote: true, address: 'github.com/acme/shop' }

/** A level of the "When it finishes" menu (`composer.auto`), as its module brings it. */
const level = (module: 'git-branches' | 'github', order: number, id: string, label: string, description: string, offered?: (project: { remote?: string } | undefined) => boolean): MountedOption<'composer.auto'> => ({
  place: 'composer.auto',
  id,
  order,
  label,
  description,
  ...(offered ? { offered } : {}),
  package: `@openagt/${module}`,
  module,
  projects: ['p1'],
  sessions: true,
})
/** github's levels are offered where the project is on GitHub, as its module says. */
const onGithub = (project: { remote?: string } | undefined) => project === undefined || project.remote?.split('/')[0] === 'github.com'
const AUTO = mountedOf({
  options: {
    'composer.auto': [
      level('git-branches', 10, 'commit', 'Commit', 'It commits its work on its branch.'),
      level('git-branches', 20, 'branch', 'Publish branch', 'It commits and pushes its branch.', project => project === undefined || project.remote !== undefined),
      level('github', 30, 'pr', 'Open PR', 'It commits, pushes its branch and opens a pull request.', onGithub),
      level('github', 40, 'merge', 'Merge on green', 'It opens a pull request set to merge once its checks pass.', onGithub),
    ],
  },
})
/** The form, with the levels git-branches and github bring mounted. */
const render = (page: ReactElement) => renderPage(page, { wrapper: ({ children }) => <ModulesContext.Provider value={AUTO}>{children}</ModulesContext.Provider> })
const props = { projectId: 'p1', files: [], context: new Set<string>(), addContext: noop, removeContext: noop, toggleContext: noop, onPickProject: noop }

describe('StartAgentForm (#1774)', () => {
  test('the project\'s commands are no buttons: they are in the box\'s `/` list, and nothing starts', async () => {
    onCommands.mockResolvedValue({ commands: COMMANDS, gitHost: true })
    render(<StartAgentForm {...props} />)
    await waitFor(() => expect(onCommands).toHaveBeenCalled())
    expect(screen.queryByRole('button', { name: '/work-queue' })).toBeNull()
    expect(start).not.toHaveBeenCalled()
  })

  test("Start hands what the modules' controls picked to the run, and selects the run it answers", async () => {
    onCommands.mockResolvedValue({ commands: [], gitHost: true })
    start.mockResolvedValue({ agentId: 'r1' })
    const onAgentStarted = vi.fn()
    render(<StartAgentForm {...props} onAgentStarted={onAgentStarted} />)
    pickOptions(ON_CODEX)
    fireEvent.click(screen.getByText('submit-typed'))
    await waitFor(() => expect(onAgentStarted).toHaveBeenCalledWith('do the thing', 'r1', undefined, expect.anything()))
    expect(start).toHaveBeenCalledWith('p1', 'do the thing', { options: ON_CODEX })
  })

  test('the images go with the Start and to the run\'s page, and the draft lets them go with the words once the run is started', async () => {
    onCommands.mockResolvedValue({ commands: [], gitHost: true })
    start.mockResolvedValue({ agentId: 'r1' })
    keepDraftAttachments('launcher:p1', [SHOT])
    const onAgentStarted = vi.fn()
    render(<StartAgentForm {...props} onAgentStarted={onAgentStarted} />)
    fireEvent.click(screen.getByText('submit-image'))
    await waitFor(() => expect(onAgentStarted).toHaveBeenCalledWith('what does it say?', 'r1', undefined, expect.objectContaining({ attachments: [SHOT] })))
    expect(start).toHaveBeenCalledWith('p1', 'what does it say?', { images: [SHOT] })
    expect(keptDraftAttachments('launcher:p1')).toEqual([])
  })

  test('a start carries the words: the box keeps them for the move\'s picture, its update drops the draft, and the box is emptied once the move is over, also where the page stayed', async () => {
    onCommands.mockResolvedValue({ commands: [], gitHost: true })
    start.mockResolvedValue({ agentId: 'r1' })
    keepDraft('launcher:p1', 'do the thing')
    let update: (() => void) | undefined
    let over = () => {}
    const finished = new Promise<void>(resolve => (over = resolve))
    const reduced = window.matchMedia
    window.matchMedia = (query: string) => ({ ...reduced(query), matches: false })
    document.startViewTransition = ((callback: () => void) => {
      update = callback
      return { finished }
    }) as unknown as typeof document.startViewTransition
    try {
      const onAgentStarted = vi.fn()
      render(<StartAgentForm {...props} onAgentStarted={onAgentStarted} />)
      fireEvent.click(screen.getByText('submit-typed'))
      await waitFor(() => expect(update).toBeDefined())
      expect(keptDraft('launcher:p1')).toBe('do the thing')
      expect(onAgentStarted).not.toHaveBeenCalled()
      update!()
      expect(onAgentStarted).toHaveBeenCalled()
      expect(keptDraft('launcher:p1')).toBeUndefined()
      expect(composerClear).not.toHaveBeenCalled()
      over()
      await waitFor(() => expect(composerClear).toHaveBeenCalled())
    } finally {
      window.matchMedia = reduced
      delete (document as { startViewTransition?: unknown }).startViewTransition
    }
  })

  test('while the start is asked for, the form says nothing of it, no dots and no words: the log\'s own last row says it', async () => {
    onCommands.mockResolvedValue({ commands: [], gitHost: true })
    let answer!: (result: { agentId: string }) => void
    start.mockReturnValue(new Promise(resolve => (answer = resolve)))
    const { container } = render(<StartAgentForm {...props} />)
    act(() => (composerProps.current.onLoaded as (label: string, replaced: boolean) => void)('footer', false))
    fireEvent.click(screen.getByText('submit-typed'))
    // Long past the moment a start used to be said in.
    await act(() => new Promise(resolve => setTimeout(resolve, 400)))
    expect(screen.queryByRole('status')).toBeNull()
    expect(container.querySelector('.dot-wave')).toBeNull()
    await act(async () => answer({ agentId: 'r1' }))
    expect(screen.queryByRole('status')).toBeNull()
  })

  test('on the Overview the notes hang under the box\'s row: the page\'s own line is right above the box, and a note there would be drawn across it', async () => {
    onCommands.mockResolvedValue({ commands: [], gitHost: true })
    const { unmount } = render(<StartAgentForm {...props} onOverview />)
    await waitFor(() => expect(composerProps.current.notesUnder).toBe(true))
    unmount()
    render(<StartAgentForm {...props} />)
    await waitFor(() => expect(composerProps.current.notesUnder).toBe(false))
  })

  test('on the Overview, a step its "Set up OpenAgent" card shows is said there alone: the item about the run that says it again is left out under the box; with the card hidden, it is said', async () => {
    onCommands.mockResolvedValue({ commands: [], gitHost: true })
    const step = { module: 'github', kind: 'setup', scope: 'computer', id: 'no-account', words: 'Connect GitHub', fix: { label: 'Add a GitHub account', action: 'add-account' } }
    const again = { module: 'github', kind: 'setup', scope: 'run', id: 'run-account', words: 'Connect GitHub', detail: 'An account of its own.', fix: { label: 'Connect GitHub', action: 'add-account' }, step: 'no-account' }
    const other = { module: 'sessions', kind: 'setup', scope: 'run', id: 'agent:codex', words: 'Codex is not logged in.' }
    onAttention.mockImplementation(async (projectId: string | null) => ({ items: projectId === null ? [step] : [again, other], whole: true }))
    const { unmount } = render(<StartAgentForm {...props} onOverview />)
    await screen.findByRole('region', { name: '1 step to start a session' })
    expect(screen.getByRole('region', { name: '1 step to start a session' }).textContent).toBe('1 step to start a session' + '1' + 'Codex is not logged in.')
    unmount()
    // The card's ✕ took it off: the box says the step.
    prefs.current = { onboardingDismissed: true }
    render(<StartAgentForm {...props} onOverview />)
    await screen.findByRole('region', { name: '2 steps to start a session' })
    expect(screen.getByText('An account of its own.')).toBeTruthy()
  })

  test('a loaded prompt is said above the box, over the page, so the box does not move', async () => {
    onCommands.mockResolvedValue({ commands: [], gitHost: true })
    render(<StartAgentForm {...props} />)
    act(() => (composerProps.current.onLoaded as (label: string, replaced: boolean) => void)('footer', false))
    expect(screen.getByRole('status').textContent).toBe('footer loaded — review or edit, then Start')
    expect(screen.getByRole('status').parentElement!.dataset.testid).toBe('notes')
  })

  test('a refused start gives the prompt the focus, however Start was pressed: typing goes on in it', async () => {
    onCommands.mockResolvedValue({ commands: [], gitHost: true })
    start.mockResolvedValue(undefined)
    render(<StartAgentForm {...props} />)
    fireEvent.click(screen.getByText('submit-typed'))
    await waitFor(() => expect(composerFocus).toHaveBeenCalledTimes(1))
  })

  test('the prompt takes the caret when the launcher opens, except on a phone, where the keyboard would rise over the page', () => {
    onCommands.mockResolvedValue({ commands: [], gitHost: true })
    render(<StartAgentForm {...props} />)
    expect(composerProps.current.autoFocus).toBe(true)
    cleanup()
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: true, media: query, addEventListener: () => {}, removeEventListener: () => {} }))
    render(<StartAgentForm {...props} />)
    expect(composerProps.current.autoFocus).toBe(false)
    vi.unstubAllGlobals()
  })

  test('why no run started is a box above the message box: what is wrong as its title, in the page\'s own text size, then what follows smaller; nothing of the page shows through it', async () => {
    onCommands.mockResolvedValue({ commands: [], gitHost: true })
    startSays.error = 'The run could not start: its worktree could not be made. Git says: fatal: invalid reference: my/work.'
    render(<StartAgentForm {...props} />)
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe(startSays.error)
    // Said wrong by its tint and its mark; the words in the text's own colour, which reads on the tint.
    expect(alert.className).toContain('var(--color-danger)_8%,var(--color-background)')
    expect(alert.className).toContain('text-foreground')
    expect(alert.querySelector('svg')!.getAttribute('class')).toContain('text-danger')
    const title = within(alert).getByText('The run could not start: its worktree could not be made.')
    expect(title.className).toContain('text-sm')
    expect(within(alert).getByText('Git says: fatal: invalid reference: my/work.').className).toContain('text-xs')
    expect(alert.parentElement!.dataset.testid).toBe('notes')
  })

  test("the form's line of the box's menu: \"When it finishes\"; the files picked are chips in the box", async () => {
    onCommands.mockResolvedValue(WITH_BRANCHES)
    render(<StartAgentForm {...props} context={new Set(['src/app.ts'])} />)
    await waitFor(autoMenu)
    expect(autoPick()).toBe('Commit')
    expect(screen.getByTestId('files').textContent).toBe('src/app.ts')
  })

  test("the menu button's hover says the form's own pick with the menu shut, the level; the modules' lines say theirs", async () => {
    onCommands.mockResolvedValue(WITH_BRANCHES)
    defaults.current = { default: { publish: 'merge' } }
    render(<StartAgentForm {...props} projectName="gemstack" />)
    await waitFor(() => expect(gearSaid()).toBe('Merge on green'))
    cleanup()
    forgetRemembered()
    defaults.current = { default: { publish: 'nothing' } }
    render(<StartAgentForm {...props} />)
    await waitFor(() => expect(gearSaid()).toBe('Auto off'))
  })

  test('a session with no project: the menu has "When it finishes", which goes with the Start', async () => {
    onCommands.mockResolvedValue(null)
    start.mockResolvedValue({ agentId: 'r1' })
    render(<StartAgentForm {...props} projectId="session" />)
    await waitFor(() => expect(gearSaid()).toBe('Commit'))
    expect(autoPick()).toBe('Commit')
    expect(publishOptions()[0]).toBe('Off')
    fireEvent.click(screen.getByRole('radio', { name: 'Open PR' }))
    expect(gearSaid()).toBe('Open PR')
    // The level goes for the repos a module's control picks; with none, the host drops it.
    fireEvent.click(screen.getByText('submit-typed'))
    await waitFor(() => expect(start).toHaveBeenCalledWith('session', 'do the thing', { publish: 'pr' }))
  })

  test('the publish options: the line reads what the profile says, else Commit, and the Start carries no pick, left to the daemon; a pick is shown and carried, Off too, for this session alone: the next one starts on the profile\'s again (#3072)', async () => {
    onCommands.mockResolvedValue(WITH_BRANCHES)
    start.mockResolvedValue({ agentId: 'r1' })
    render(<StartAgentForm {...props} />)
    expect(autoPick()).toBe('Commit')
    fireEvent.click(screen.getByText('submit-typed'))
    await waitFor(() => expect(start).toHaveBeenLastCalledWith('p1', 'do the thing', {}))
    cleanup()
    forgetRemembered()

    defaults.current = { default: { publish: 'merge' } }
    render(<StartAgentForm {...props} />)
    await waitFor(() => expect(autoPick()).toBe('Merge on green'))
    // Off once it is read that the project's folder is not offered here.
    await waitFor(() => expect(publishOptions()).toEqual(['Off', 'Commit', 'Publish branch', 'Open PR', 'Merge on green']))
    fireEvent.click(screen.getByText('submit-typed'))
    await waitFor(() => expect(start).toHaveBeenCalledTimes(2))
    expect(start).toHaveBeenLastCalledWith('p1', 'do the thing', {})

    fireEvent.click(screen.getByRole('radio', { name: 'Off' }))
    // Where the session works is read again for Off.
    await waitFor(() => expect(autoPick()).toBe('Off'))
    fireEvent.click(screen.getByText('submit-typed'))
    await waitFor(() => expect(start).toHaveBeenLastCalledWith('p1', 'do the thing', { publish: 'nothing' }))
    await waitFor(() => expect(autoPick()).toBe('Merge on green'))
    expect(updatePreferences).not.toHaveBeenCalled()
  })

  test("where the project's folder is offered it is the first pick, in Off's place, and the one a session starts at with no pick and none in its profile; the check is asked for a session that works there; a level from Commit on takes a branch of its own; a pick goes with the Start (#3072)", async () => {
    onCommands.mockResolvedValue(WITH_BRANCHES)
    onWorksIn.mockImplementation(async (_project, _options, publish) => ({ place: takesBranch(publish as never) ? 'branch' : 'folder' }))
    start.mockResolvedValue({ agentId: 'r1' })
    render(<StartAgentForm {...props} />)
    await waitFor(() => expect(autoPick()).toBe('Project’s folder'))
    expect(publishOptions()).toEqual(['Project’s folder', 'Commit', 'Publish branch', 'Open PR', 'Merge on green'])
    expect(gearSaid()).toBe('Project’s folder')
    await waitFor(() => expect(onStartCheck).toHaveBeenLastCalledWith('p1', { 'git-branches': { worksIn: 'folder' } }))
    expect(onStartCheck).toHaveBeenCalledTimes(1)
    await waitFor(() => expect((composerProps.current.controlBox as { worksIn?: string }).worksIn).toBe('folder'))
    fireEvent.click(screen.getByText('submit-typed'))
    await waitFor(() => expect(start).toHaveBeenCalledWith('p1', 'do the thing', {}))

    // Commit picked: the session works on a branch of its own, the folder still a press away.
    fireEvent.click(screen.getByRole('radio', { name: 'Commit' }))
    expect(autoPick()).toBe('Commit')
    await waitFor(() => expect((composerProps.current.controlBox as { worksIn?: string }).worksIn).toBe('branch'))
    expect(publishOptions()[0]).toBe('Project’s folder')
    fireEvent.click(screen.getByText('submit-typed'))
    await waitFor(() => expect(start).toHaveBeenLastCalledWith('p1', 'do the thing', { publish: 'commit' }))
    // The pick was that session's: the next starts in the folder again; picked back after another, the folder goes with the Start.
    await waitFor(() => expect(autoPick()).toBe('Project’s folder'))
    fireEvent.click(screen.getByRole('radio', { name: 'Commit' }))
    fireEvent.click(screen.getByRole('radio', { name: 'Project’s folder' }))
    fireEvent.click(screen.getByText('submit-typed'))
    await waitFor(() => expect(start).toHaveBeenLastCalledWith('p1', 'do the thing', { publish: 'folder' }))

    // A profile at Off, where the folder is offered, starts in the folder.
    cleanup()
    forgetRemembered()
    defaults.current = { default: { publish: 'nothing' } }
    render(<StartAgentForm {...props} />)
    await waitFor(() => expect(autoPick()).toBe('Project’s folder'))
  })

  test("where something picked takes a branch of its own, the project's folder is not offered and the row says why; Off is back in its place", async () => {
    onCommands.mockResolvedValue(WITH_BRANCHES)
    const why = 'Leaving out some of the project’s skills takes a branch of its own.'
    onWorksIn.mockResolvedValue({ place: 'branch', why })
    render(<StartAgentForm {...props} />)
    await waitFor(() => expect(autoMenu().textContent).toContain(why))
    expect(publishOptions()).toEqual(['Off', 'Commit', 'Publish branch', 'Open PR', 'Merge on green'])
    expect(autoPick()).toBe('Commit')
  })

  test('another session at work in the project’s folder is said above the box, with Commit, on a branch of its own, one press away for this session', async () => {
    onCommands.mockResolvedValue(WITH_BRANCHES)
    onWorksIn.mockResolvedValue({ place: 'folder', others: 1 })
    start.mockResolvedValue({ agentId: 'r1' })
    render(<StartAgentForm {...props} />)
    expect(await screen.findByText('Another session is working in the project’s folder.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Commit on its own branch' }))
    fireEvent.click(screen.getByText('submit-typed'))
    await waitFor(() => expect(start).toHaveBeenCalledWith('p1', 'do the thing', { publish: 'commit' }))
  })

  test("the controls are handed what the session's profile starts it with, another profile's once it is picked; nothing before it is read (#3072)", async () => {
    onCommands.mockResolvedValue(WITH_BRANCHES)
    defaults.current = { default: { ...ON_CODEX, publish: 'pr' }, reviewer: { plugins: { without: ['logs'] } } }
    render(<StartAgentForm {...props} />)
    const handed = () => (composerProps.current.controlBox as { defaults?: object }).defaults
    expect(handed()).toBeUndefined()
    // How far the work goes is the form's own row, no module's.
    await waitFor(() => expect(handed()).toEqual(ON_CODEX))
    expect(autoPick()).toBe('Open PR')
    pickOptions({ profiles: { profile: 'reviewer' } })
    await waitFor(() => expect(handed()).toEqual({ plugins: { without: ['logs'] } }))
    expect(autoPick()).toBe('Commit')
  })

  test("what was picked goes along to another project's launcher, and is let go once its session is started (#3072)", async () => {
    onCommands.mockResolvedValue(WITH_BRANCHES)
    start.mockResolvedValue({ agentId: 'r1' })
    const { unmount } = render(<StartAgentForm {...props} />)
    pickOptions(ON_CODEX)
    fireEvent.click(await screen.findByRole('radio', { name: 'Off' }))
    unmount()
    render(<StartAgentForm {...props} projectId="p2" />)
    fireEvent.click(screen.getByText('submit-typed'))
    await waitFor(() => expect(start).toHaveBeenCalledWith('p2', 'do the thing', { options: ON_CODEX, publish: 'nothing' }))
    await waitFor(() => expect((composerProps.current.controlBox as { options: object }).options).toEqual({}))
  })

  test('a refused start keeps what was picked, for the next try', async () => {
    onCommands.mockResolvedValue(WITH_BRANCHES)
    start.mockResolvedValue(undefined)
    render(<StartAgentForm {...props} />)
    pickOptions(ON_CODEX)
    fireEvent.click(screen.getByText('submit-typed'))
    await waitFor(() => expect(composerFocus).toHaveBeenCalled())
    expect((composerProps.current.controlBox as { options: object }).options).toEqual(ON_CODEX)
  })

  test('a project not on GitHub is offered Off, Commit and Publish branch only, and a pull request the profile asks for reads as the branch, which is where the daemon holds it', async () => {
    onCommands.mockResolvedValue({ commands: [], gitHost: false })
    defaults.current = { default: { publish: 'merge' } }
    start.mockResolvedValue({ agentId: 'r1' })
    render(<StartAgentForm {...props} />)
    await waitFor(() => expect(autoPick()).toBe('Publish branch'))
    await waitFor(() => expect(publishOptions()).toEqual(['Off', 'Commit', 'Publish branch']))
    fireEvent.click(screen.getByText('submit-typed'))
    await waitFor(() => expect(start).toHaveBeenCalledWith('p1', 'do the thing', {}))
  })

  test('a project with no remote is offered Off and Commit; its line reads Commit until the person picks, and with a profile that publishes too', async () => {
    onCommands.mockResolvedValue({ commands: [], gitHost: false, remote: false })
    render(<StartAgentForm {...props} />)
    await waitFor(() => expect(autoPick()).toBe('Commit'))
    await waitFor(() => expect(publishOptions()).toEqual(['Off', 'Commit']))
    cleanup()
    forgetRemembered()
    defaults.current = { default: { publish: 'merge' } }
    render(<StartAgentForm {...props} />)
    await waitFor(() => expect((composerProps.current.controlBox as { defaults?: object }).defaults).toBeDefined())
    expect(autoPick()).toBe('Commit')
    await waitFor(() => expect(publishOptions()).toEqual(['Off', 'Commit']))
  })

  test('what this page says goes with the Start, for the run\'s page until its record says it: the level, the controls\' picks', async () => {
    onCommands.mockResolvedValue(WITH_BRANCHES)
    defaults.current = { default: { publish: 'pr' } }
    start.mockResolvedValue({ agentId: 'r1' })
    const onAgentStarted = vi.fn()
    render(<StartAgentForm {...props} projectName="gemstack" onAgentStarted={onAgentStarted} />)
    await waitFor(() => expect(autoPick()).toBe('Open PR'))
    pickOptions(ON_CODEX)
    fireEvent.click(screen.getByText('submit-typed'))
    await waitFor(() => expect(onAgentStarted).toHaveBeenCalled())
    expect(onAgentStarted.mock.lastCall![3]).toEqual({ publish: 'pr', options: ON_CODEX })
  })

  test("no pick made: neither is sent, so the run's own default holds", async () => {
    onCommands.mockResolvedValue({ commands: [], gitHost: true })
    start.mockResolvedValue({ agentId: 'r1' })
    render(<StartAgentForm {...props} />)
    fireEvent.click(screen.getByText('submit-typed'))
    await waitFor(() => expect(start).toHaveBeenCalledWith('p1', 'do the thing', {}))
  })

  test('before the project is read, and once it is, nothing is said and the submit is on', async () => {
    onCommands.mockResolvedValue({ commands: [], gitHost: true })
    render(<StartAgentForm {...props} />)
    expect(screen.queryByRole('alert')).toBeNull()
    await waitFor(() => expect(onCommands).toHaveBeenCalledWith('p1'))
    expect(screen.queryByRole('alert')).toBeNull()
    expect((screen.getByText('submit-typed') as HTMLButtonElement).disabled).toBe(false)
  })

  test("a host picked in \"Run on\" runs the run: the check is that host's, the Start names it, and the run's page says it by its name (#2394)", async () => {
    onCommands.mockResolvedValue({ commands: [], gitHost: true, remote: true, address: 'github.com/acme/shop' })
    onRunHosts.mockResolvedValue([{ id: 'actions', label: 'GitHub Actions' }])
    // This computer's check finds nothing; the host's what would stop a run there.
    onStartCheck.mockImplementation(async (_projectId: string, _options: unknown, on?: string) => (on === 'actions' ? { problems: ['Its repository has no workflow openagent-agent.yml yet.'], warnings: [] } : null))
    selectHost('actions')
    start.mockResolvedValue({ agentId: 'r4' })
    const onAgentStarted = vi.fn()
    render(<StartAgentForm {...props} onAgentStarted={onAgentStarted} />)
    await waitFor(() => expect(onStartCheck).toHaveBeenCalledWith('p1', {}, 'actions'))
    // What stops a run there is the host's check to say: the modules are asked of this project alone, not of a run here.
    await waitFor(() => expect(onAttention).toHaveBeenLastCalledWith('p1', undefined))
    expect((await screen.findByRole('alert')).textContent).toContain('Its repository has no workflow openagent-agent.yml yet.')
    fireEvent.click(screen.getByText('submit-typed'))
    await waitFor(() => expect(onAgentStarted).toHaveBeenCalledWith('do the thing', 'r4', 'GitHub Actions', expect.anything()))
    expect(start.mock.calls[0]![2]).toMatchObject({ host: 'actions' })
  })

  test('a host picked on a project that has none is no target: the run starts on this computer', async () => {
    onCommands.mockResolvedValue({ commands: [], gitHost: true })
    selectHost('actions')
    start.mockResolvedValue({ agentId: 'r5' })
    render(<StartAgentForm {...props} />)
    await waitFor(() => expect(onStartCheck).toHaveBeenCalledWith('p1', {}))
    fireEvent.click(screen.getByText('submit-typed'))
    await waitFor(() => expect(start).toHaveBeenCalled())
    expect(start.mock.calls[0]![2]).not.toHaveProperty('host')
  })

  test("what would stop the run is said before the Start, for the controls' picks; a warning is said too, and neither turns Start off", async () => {
    onCommands.mockResolvedValue({ commands: [], gitHost: true })
    onStartCheck.mockResolvedValue({ problems: ['`codex` is not logged in. Run `codex login`, then start again.'], warnings: ['`gh` is not logged in.'] })
    render(
      <ModulesContext.Provider value={mountedOf({ renders: [MARKDOWN_RENDER] })}>
        <StartAgentForm {...props} />
      </ModulesContext.Provider>,
    )
    pickOptions(ON_CODEX)
    await waitFor(() => expect(onStartCheck).toHaveBeenCalledWith('p1', ON_CODEX))
    await waitFor(() => expect(screen.getAllByRole('alert')).toHaveLength(2))
    const [problem, warning] = screen.getAllByRole('alert')
    // Its sentences are lines of markdown, as the chat draws a line: what they put in backticks is code, not the backticks themselves.
    const lines = (alert: HTMLElement) => [...alert.querySelectorAll('[data-markdown-look="inline"]')].map(line => line.textContent)
    expect(lines(problem!)).toEqual(['`codex` is not logged in.', 'Run `codex login`, then start again.'])
    expect(lines(warning!)).toEqual(['`gh` is not logged in.'])
    expect(problem!.querySelector('svg')!.getAttribute('class')).toContain('text-danger')
    expect(warning!.querySelector('svg')!.getAttribute('class')).toContain('text-warning')
    expect((screen.getByText('submit-typed') as HTMLButtonElement).disabled).toBe(false)
    // Above the box, over the page: the box does not move when they come.
    expect(problem!.parentElement!.dataset.testid).toBe('notes')
  })

  test("a problem a module's item about the run says is said once, by the item with its press; with no such item, by the check's line", async () => {
    onCommands.mockResolvedValue({ commands: [], gitHost: true })
    const line = '`claude` is not logged in. Run `claude auth login`, then start again.'
    onStartCheck.mockResolvedValue({ problems: [line], warnings: [], fix: { kind: 'log-in', command: 'claude auth login', problem: line } })
    const item = { module: '@openagt/sessions', kind: 'setup', scope: 'run', id: 'agent:claude-code', words: 'Claude Code is not logged in', fix: { label: 'Add account', href: '/accounts' } }
    onAttention.mockResolvedValue({ items: [item], whole: true })
    render(<StartAgentForm {...props} />)
    const press = await screen.findByRole('link', { name: 'Add account' })
    await waitFor(() => expect(onStartCheck).toHaveBeenCalled())
    await act(() => new Promise(resolve => setTimeout(resolve, 50)))
    // The item, a step with its press; the check's line, which it says, not at all.
    expect(screen.getByRole('region', { name: '1 step to start a session' }).contains(press)).toBe(true)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByText(/then start again/)).toBeNull()
    cleanup()
    forgetRemembered()
    onAttention.mockResolvedValue({ items: [], whole: true })
    render(<StartAgentForm {...props} />)
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('then start again'))
  })

  test("a check's line a module's item says again, by `problem`, is left out: a new user reads \"Connect GitHub\" with its press, not a line with nothing to press; once the press ran, the items are asked again at once", async () => {
    onCommands.mockResolvedValue({ commands: [], gitHost: true })
    const line = "OpenAgent has no GitHub account: add one in OpenAgent's Settings › Accounts"
    onStartCheck.mockResolvedValue({ problems: [line], warnings: [] })
    const run = vi.fn(async () => ({ ok: true as const, said: '@octo-agent is added.' }))
    const connect: MountedAction<'attention.fix'> = { place: 'attention.fix', id: 'add-account', label: 'Add a GitHub account', run, package: '@openagt/github', module: 'github', projects: [] }
    const item = { module: 'github', kind: 'setup', scope: 'run', id: 'run-account', words: 'Connect GitHub', fix: { label: 'Connect GitHub', action: 'add-account' }, problem: line }
    onAttention.mockResolvedValue({ items: [item], whole: true })
    render(
      <ModulesContext.Provider value={{ ...AUTO, actions: { ...AUTO.actions, 'attention.fix': [connect] } }}>
        <StartAgentForm {...props} />
      </ModulesContext.Provider>,
    )
    const press = await screen.findByRole('button', { name: 'Connect GitHub' })
    await waitFor(() => expect(onStartCheck).toHaveBeenCalled())
    // Said as a step to take, numbered in a card with its press, not as an error.
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('region', { name: '1 step to start a session' }).textContent).toBe('1 step to start a session' + '1' + 'Connect GitHub' + 'Connect GitHub')
    const asked = onAttention.mock.calls.length
    onAttention.mockResolvedValue({ items: [], whole: true })
    fireEvent.click(press)
    await waitFor(() => expect(run).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(onAttention.mock.calls.length).toBeGreaterThan(asked))
  })

  test("where the session works is the projects module's control, before the row's own: the launcher's box lets it move the launcher to another project, or to none, the typed prompt taken along", () => {
    onCommands.mockResolvedValue({ commands: [], gitHost: true })
    const onPickProject = vi.fn()
    render(<StartAgentForm {...props} projectName="gemstack" onPickProject={onPickProject} />)
    // No project word of the shell's, nor a branch: the row above the box is the modules' controls alone.
    expect(startsAt()).toBe('')
    const box = composerProps.current.controlBox as { in: string; projectId: string; pickProject: (id: string | undefined) => void }
    expect(box.in).toBe('launcher')
    expect(box.projectId).toBe('p1')
    ;(composerProps.current.onPromptChange as (value: string) => void)('fix the login page')
    act(() => box.pickProject('alpha-1'))
    expect(onPickProject).toHaveBeenLastCalledWith('alpha-1')
    expect(takePendingDraft()).toBe('fix the login page')
    act(() => box.pickProject(undefined))
    expect(onPickProject).toHaveBeenLastCalledWith('session')
    // No heading over the box: the page is laid out as an agent's chat, whose box has none.
    expect(screen.queryByText('Start an agent')).toBeNull()
  })

  test('typing after a failed start drops the red line', () => {
    onCommands.mockResolvedValue({ commands: [], gitHost: true })
    startReset.mockClear()
    startSays.error = 'Could not start: the prompt is empty.'
    render(<StartAgentForm {...props} />)
    act(() => (composerProps.current.onPromptChange as (value: string) => void)('a'))
    expect(startReset).toHaveBeenCalledTimes(1)
    startSays.error = null
  })

  test("a pick changed after a failed start drops the red line: a start on its own branch refused for want of an account, then the project's folder picked", async () => {
    onCommands.mockResolvedValue(WITH_BRANCHES)
    startReset.mockClear()
    onWorksIn.mockImplementation(async (_project, _options, publish) => ({ place: takesBranch(publish as never) ? 'branch' : 'folder' }))
    defaults.current = { default: { publish: 'pr' } }
    const { rerender } = render(<StartAgentForm {...props} />)
    await waitFor(() => expect((composerProps.current.controlBox as { worksIn?: string }).worksIn).toBe('branch'))
    // The Start, refused.
    startSays.error = 'OpenAgent has no GitHub account.'
    rerender(<StartAgentForm {...props} />)
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(startReset).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('radio', { name: 'Project’s folder' }))
    await waitFor(() => expect(startReset).toHaveBeenCalled())
    startSays.error = null
  })

  test("the picked files ride the prompt as one line at its end, after the command's own words", async () => {
    onCommands.mockResolvedValue({ commands: [], gitHost: true })
    start.mockResolvedValue({ agentId: 'r1' })
    render(<StartAgentForm {...props} context={new Set(['src/app.ts'])} />)
    fireEvent.click(screen.getByText('submit-typed'))
    await waitFor(() => expect(start).toHaveBeenCalledWith('p1', 'do the thing\n\nContext: src/app.ts', {}))
  })
})
