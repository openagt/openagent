import { useState } from 'react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { resetBuildWatch } from '../lib/build-watch.js'
import { UpdateNoticeContext, type UpdateNotice } from '../lib/update-notice.js'
import { refreshPreferences } from '../lib/preferences.js'
import { forgetRemembered } from '../lib/use-async.js'

import { ModulesContext, byMountOrder, mountedOf, type MountedModules, type MountedView } from '../lib/use-modules.js'
import { CalendarClock, Database, FolderGit2, Globe, GraduationCap, Puzzle, Ticket, UserRound } from 'lucide-react'
import { checked, choices, pick, showing } from '../test-controls.js'

// The reads Settings makes, answered as an empty computer: no editors detected, no stored
// preferences.
const prefsRead = vi.hoisted(() => vi.fn(async (): Promise<Record<string, unknown>> => ({})))
// What the page saves, one call per pick with the keys it changed. Answered as an OpenAgent that could
// not store it: the page then keeps showing the pick it was given, which is what the tests read.
const prefsSaved = vi.hoisted(() => vi.fn(async (_patch: Record<string, unknown>): Promise<{ ok: true; preferences: Record<string, unknown> } | { ok: false; error: string }> => ({ ok: false, error: 'failed to save preferences' })))
vi.mock('../rpc/preferences.js', async importOriginal => ({
  ...(await importOriginal<typeof import('../rpc/preferences.js')>()),
  onPreferences: prefsRead,
  patchPreferences: prefsSaved,
}))

// Settings › Plugins' reads, every project's and one project's: its own suite draws them; here they are where the entries go.
const onPlugins = vi.hoisted(() => vi.fn())
const onProjectPlugins = vi.hoisted(() => vi.fn())
vi.mock('../rpc/plugins.js', () => ({ onPlugins, onProjectPlugins, sendSwitchPlugin: vi.fn() }))

// Its own suite reads the accounts; here the entry is its name.
vi.mock('./RepoSourcesSettings.js', () => ({ REPO_SOURCES_ENTRY: 'repos', RepoSourcesSettings: () => <p>Where repos are found</p> }))
vi.mock('../rpc/reads.js', async importOriginal => ({
  ...(await importOriginal<typeof import('../rpc/reads.js')>()),
  onPreferences: vi.fn(async () => ({})),
  onDetectedEditors: vi.fn(async () => []),
}))

import { SettingsList, SettingsMain, type SettingsProps } from './SettingsPage.js'
import { useIsMobile } from '../lib/use-mobile.js'

/** Settings as the shell lays it out: its list in the column, its entry in the main area; on a phone, the page alone. */
function SettingsPage(props: SettingsProps) {
  const phone = useIsMobile()
  return (
    <>
      {!phone && (
        <aside>
          <SettingsList {...props} />
        </aside>
      )}
      <main>
        <SettingsMain {...props} />
      </main>
    </>
  )
}

import type { ProjectSummary } from '../../src/index.js'

const onClose = vi.fn()

/** Settings as the shell holds it: the entry shown and its item are the address's, and picking one changes them. */
function Shown({ start, item, scope, projects }: { start: string; item?: string; scope: string | null; projects: ProjectSummary[] }) {
  const [at, setAt] = useState<{ entry: string; item?: string | undefined }>({ entry: start, item })
  return <SettingsPage entry={at.entry} openItem={at.item} onEntry={(entry, item) => setAt({ entry, item })} onClose={onClose} scope={scope} projects={projects} />
}

/** Settings opened on `entry` (its first one when `''`), with the sidebar's pick and the registered projects. */
const open = (entry = '', { scope = null, projects = [] }: { scope?: string | null; projects?: Partial<ProjectSummary>[] } = {}) =>
  render(<Shown start={entry} scope={scope} projects={projects as ProjectSummary[]} />)

afterEach(() => {
  cleanup()
  forgetRemembered()
  resetBuildWatch()
  localStorage.clear()
  prefsSaved.mockClear()
  onClose.mockClear()
  vi.unstubAllGlobals()
})

/** A row picked from a list, by its label: the button that shows its pick and opens its list. */
const select = (label: string) => screen.getByRole('combobox', { name: label })
/** What the page saved, in order: the keys of each pick. */
const saves = () => prefsSaved.mock.calls.map(([patch]) => patch)

describe('Settings dropdowns (#1172)', () => {
  test('no dropdown renders with nothing in it', async () => {
    // The reported paper cut was an empty dropdown at the bottom of this page: a control you can
    // open and not use, which reads as broken rather than as "no choices here". The control itself
    // did not survive the deletions on this branch, so this asserts the property rather than
    // hunting the instance — the next dynamic option list is the one that would bring it back.
    open('appearance')
    const usable = async (names: string[]) => {
      const selects = screen.getAllByRole('combobox')
      // Settings really did render its controls: each row picked from a list, by its name.
      expect(selects.map(select => select.getAttribute('aria-label'))).toEqual(names)
      for (const select of selects) {
        expect((await choices(select)).length).toBeGreaterThan(0)
        // And none shows an empty button: the pick is said in words before the list is opened.
        expect(showing(select)).not.toBe('')
      }
    }
    await usable(['Font', 'Code font', 'File preview font', 'Editor'])
  })

  test('an editor list OpenAgent could not fill still leaves a usable Editor row', async () => {
    // Its options are the one list on the page assembled at run time. Default is a real
    // choice rather than a placeholder, so the row stays operable with nothing detected.
    open('appearance')
    expect(await choices(select('Editor'))).toEqual(['Default'])
    // It is the pick, though its value is no text.
    expect(showing(select('Editor'))).toBe('Default')
  })

})

describe('Settings › Appearance, its pictures and swatches', () => {
  const picked = (group: string) => within(screen.getByRole('radiogroup', { name: group })).getAllByRole('radio').filter(checked).map(radio => radio.textContent || radio.getAttribute('aria-label'))

  test('picking a theme saves it, and its picture shows picked', async () => {
    prefsRead.mockResolvedValueOnce({})
    refreshPreferences()
    open('appearance')
    await waitFor(() => expect(picked('Theme')).toEqual(['System']))
    expect(within(screen.getByRole('radiogroup', { name: 'Theme' })).getAllByRole('radio').map(radio => radio.textContent)).toEqual(['System', 'Light', 'Dark'])
    fireEvent.click(screen.getByRole('radio', { name: 'Dark' }))
    expect(saves()).toEqual([{ theme: 'dark' }])
    await waitFor(() => expect(picked('Theme')).toEqual(['Dark']))
  })

  test("the primary colour's swatches, the default first", async () => {
    prefsRead.mockResolvedValueOnce({ accent: 'green' })
    refreshPreferences()
    open('appearance')
    await waitFor(() => expect(picked('Primary colour')).toEqual(['Green']))
    const names = within(screen.getByRole('radiogroup', { name: 'Primary colour' })).getAllByRole('radio').map(radio => radio.getAttribute('aria-label'))
    expect(names.slice(0, 3)).toEqual(['Default', 'Amber', 'Blue'])
    expect(names).toHaveLength(18)
    expect(screen.queryByRole('radio', { name: 'Neutral' })).toBeNull()
    fireEvent.click(screen.getByRole('radio', { name: 'Teal' }))
    expect(saves()).toEqual([{ accent: 'teal' }])
  })
})

test('every setting of Appearance says "Saved" beside it once it is stored, and nothing when it could not be (#3142)', async () => {
  prefsRead.mockResolvedValueOnce({})
  refreshPreferences()
  open('appearance')
  // A confirmation goes after a few seconds: each is looked for in its own line, the theme's heading or the setting's row, never counted.
  const confirmed = (name: string) => screen.queryAllByRole('status').some(mark => mark.textContent === 'Saved' && mark.parentElement!.parentElement!.textContent!.startsWith(name))
  const changes: [name: string, change: () => unknown][] = [
    ['Theme', () => fireEvent.click(screen.getByRole('radio', { name: 'Dark' }))],
    ['Primary colour', () => fireEvent.click(screen.getByRole('radio', { name: 'Teal' }))],
    ['Font', () => pick(select('Font'), 'Inter')],
    ['Show what the coding agent thought', () => fireEvent.click(screen.getByRole('switch', { name: 'Show what the coding agent thought' }))],
  ]
  for (const [name, change] of changes) {
    prefsSaved.mockImplementationOnce(async patch => ({ ok: true, preferences: patch }))
    expect(confirmed(name), name).toBe(false)
    await change()
    await waitFor(() => expect(confirmed(name), name).toBe(true))
  }
  fireEvent.click(screen.getByRole('switch', { name: 'Keep finished turns open' }))
  await waitFor(() => expect(saves()).toHaveLength(changes.length + 1))
  expect(confirmed('Keep finished turns open')).toBe(false)
})

describe('Settings on and off rows', () => {
  const row = (label: string) => screen.getByRole('switch', { name: label })

  test('each is a switch that shows what is saved, and switching it saves that one setting at once', async () => {
    prefsRead.mockResolvedValueOnce({ showThinking: true })
    refreshPreferences()
    open('appearance')
    await waitFor(() => expect(checked(row('Show what the coding agent thought'))).toBe(true))
    // No box to tick anywhere among Settings' own rows: on and off is a switch.
    const switches = () => screen.getAllByRole('switch').map(each => [each.getAttribute('aria-label'), checked(each)])
    expect(switches()).toEqual([
      ['Show what the coding agent thought', true],
      ['Keep finished turns open', false],
      ['Set up OpenAgent on the Overview', true],
    ])
    fireEvent.click(row('Show what the coding agent thought'))
    expect(checked(row('Show what the coding agent thought'))).toBe(false)
    expect(saves()).toEqual([{ showThinking: false }])
  })

  test("a click on a switch's name switches it, as a click on the switch does", async () => {
    prefsRead.mockResolvedValueOnce({ showThinking: false })
    refreshPreferences()
    open('appearance')
    await waitFor(() => expect(checked(row('Show what the coding agent thought'))).toBe(false))
    fireEvent.click(screen.getByText('Show what the coding agent thought'))
    expect(checked(row('Show what the coding agent thought'))).toBe(true)
    expect(saves()).toEqual([{ showThinking: true }])
  })
})

describe('Settings › Appearance', () => {
  test("the Overview's Set up OpenAgent steps show again from here, once its ✕ hid it", async () => {
    prefsRead.mockResolvedValueOnce({ onboardingDismissed: true })
    refreshPreferences()
    open('appearance')
    const onboarding = screen.getByRole('switch', { name: 'Set up OpenAgent on the Overview' })
    await waitFor(() => expect(checked(onboarding)).toBe(false))
    fireEvent.click(onboarding)
    expect(saves()).toEqual([{ onboardingDismissed: false }])
    expect(checked(onboarding)).toBe(true)
  })
})

describe('the Settings list', () => {
  const mounted = (sections: MountedView<'settings.section'>[]): MountedModules => mountedOf({ views: { 'settings.section': sections } })
  const PROJECTS = [
    { id: 'p1', name: 'gemstack' },
    { id: 'p2', name: 'other' },
    { id: 'p3', name: 'plain' },
  ]
  /** A package's settings that says which projects it was given. */
  const Given = ({ projects }: { projects: { name: string }[] }) => <p>{`for: ${projects.map(p => p.name).join(', ') || 'no project'}`}</p>
  const Broken = () => {
    throw new Error('boom')
  }
  /** A package's entry with a tick per project it was given. */
  const Ticks = ({ projects }: { projects: { name: string }[] }) => {
    const [ticked, setTicked] = useState<string[]>([])
    return (
      <>
        {projects.map(p => (
          <button key={p.name} type="button" role="checkbox" aria-label={`tick of ${p.name}`} aria-checked={ticked.includes(p.name)} onClick={() => setTicked(was => (was.includes(p.name) ? was.filter(one => one !== p.name) : [...was, p.name]))} />
        ))}
      </>
    )
  }
  const PROFILE: MountedView<'settings.section'> = { place: 'settings.section', id: 'profile', title: 'Profile', icon: UserRound, order: 10, View: () => <p>Your name and picture</p>, package: '@openagt/user-info', projects: [], computer: true }
  const MODULES = mounted([
    PROFILE,
    { place: 'settings.section', id: 'claude-web', title: 'Claude web', icon: Globe, order: 90, View: Given, package: '@openagt/claude-web', projects: [], computer: true },
    { place: 'settings.section', id: 'repos', title: 'Repos', icon: FolderGit2, order: 50, View: () => <p>Where the repos are</p>, package: '@openagt/projects', projects: [], computer: true },
    {
      place: 'settings.section',
      id: 'data',
      title: 'Data',
      icon: Database,
      order: 50,
      View: ({ projects }) => <p>{`The data of ${projects.map(p => p.name).join(', ')}`}</p>,
      package: '@openagt/data',
      projects: ['p1', 'p2', 'p3'],
    },
    { place: 'settings.section', id: 'tickets', title: 'Tickets', icon: Ticket, View: Given, package: '@openagt/tickets', projects: ['p1', 'p2', 'gone'] },
    { place: 'settings.section', id: 'scheduler', title: 'Scheduler', icon: CalendarClock, View: Broken, package: '@openagt/scheduled-agents', projects: ['p2'] },
    { place: 'settings.section', id: 'skills', title: 'Skills', icon: GraduationCap, order: 10, View: Ticks, package: '@openagt/skills', projects: ['p1', 'p2', 'p3'] },
    { place: 'settings.section', id: 'list', title: 'List', icon: Puzzle, order: 60, View: Given, package: '@openagt/list', projects: ['p1', 'p2'] },
    { place: 'settings.section', id: 'github', title: 'GitHub', icon: Globe, person: true, View: ({ projects }) => <p>{`github for: ${projects.map(p => p.name).join(', ') || 'no project'}`}</p>, package: '@openagt/github', projects: ['p1'] },
    // Parts of the dashboard's own entries: drawn in them, and no entry of the list nor tab of a project.
    { place: 'settings.section', in: 'accounts', id: 'git-accounts', title: 'Git host accounts', View: Given, package: '@openagt/github', projects: ['p1'] },
    { place: 'settings.section', in: 'updates', id: 'agents', title: 'Coding agents', upToDate: async () => true, View: Given, package: '@openagt/sessions', projects: [], computer: true },
  ])
  const show = (entry: string, scope: string | null = null, item?: string, modules = MODULES) =>
    render(
      <ModulesContext.Provider value={modules}>
        <Shown start={entry} {...(item !== undefined ? { item } : {})} scope={scope} projects={PROJECTS as ProjectSummary[]} />
      </ModulesContext.Provider>,
    )
  const entries = (group: string) => within(screen.getByRole('region', { name: group })).getAllByRole('link').map(b => b.textContent)
  /** A project's page's tabs, by the project's name. */
  const tabs = (project: string) => within(screen.getByRole('navigation', { name: `${project} settings` })).getAllByRole('link').map(b => b.textContent)
  const tabShown = (project: string) => within(screen.getByRole('navigation', { name: `${project} settings` })).getAllByRole('link').find(b => b.getAttribute('aria-current') === 'page')?.textContent
  const title = () => screen.getByRole('heading', { level: 1 }).textContent

  test("the person's and this computer's entries, a project's package's entry of the person's among them; then a row per project, none of them open", () => {
    show('', 'p1')
    expect(entries('You and this computer')).toEqual(['Profile', 'Appearance', 'Accounts', 'Team', 'Plugins', 'Repos', 'GitHub', 'Updates', 'Keyboard shortcuts', 'Claude web'])
    expect(entries('Projects')).toEqual(['GEgemstack', 'OTother', 'PLplain'])
    // Opened on nothing in particular: the first entry.
    expect(title()).toBe('Profile')
    expect(screen.getByRole('link', { name: 'Profile' }).getAttribute('aria-current')).toBe('page')
    expect(screen.queryByRole('navigation', { name: 'gemstack settings' })).toBeNull()
  })

  test('the Updates row says the version that runs, then how many updates are out in orange, or a green check once all is up to date (#2755); the badge while one goes (#2637)', () => {
    const codex = { kind: 'note' as const, scope: 'computer' as const, id: 'update:codex', words: 'Codex 0.172.0 is out', update: {}, fix: { label: 'Settings › Updates', settings: 'updates' }, module: 'sessions' }
    const none: UpdateNotice = { updating: false, see: () => {}, others: [] }
    const list = (notice: UpdateNotice) => (
      <UpdateNoticeContext.Provider value={notice}>
        <ModulesContext.Provider value={MODULES}>
          <SettingsList entry="" onEntry={() => {}} onClose={onClose} scope="p1" projects={PROJECTS as ProjectSummary[]} />
        </ModulesContext.Provider>
      </UpdateNoticeContext.Provider>
    )
    const row = (name: string) => screen.getByRole('link', { name })
    const marks = (of: HTMLElement) => [of.querySelector('[data-count]')?.textContent, of.querySelector('[data-up-to-date]') !== null, of.querySelector('[data-update-mark]') !== null]
    const { rerender } = render(list(none))
    expect(marks(row('Updates'))).toEqual([undefined, false, false])
    // Not known yet whether all is up to date: the version alone.
    rerender(list({ ...none, version: '0.69.8' }))
    expect(marks(row('Updates: 0.69.8'))).toEqual([undefined, false, false])
    rerender(list({ ...none, version: '0.69.8', upToDate: true }))
    expect(marks(row('Updates: 0.69.8, up to date'))).toEqual([undefined, true, false])
    rerender(list({ ...none, version: 'c41d9e2 (main~3)', behind: true, out: '3 updates of OpenAgent on main', others: [codex] }))
    expect(marks(row('Updates: c41d9e2 (main~3), 2 updates out'))).toEqual(['2', false, false])
    expect(row('Updates: c41d9e2 (main~3), 2 updates out').querySelector('[title]')?.getAttribute('title')).toBe('3 updates of OpenAgent on main, Codex 0.172.0 is out')
    rerender(list({ ...none, version: '9f2e1a4 (main)', others: [codex] }))
    expect(marks(row('Updates: 9f2e1a4 (main), 1 update out'))).toEqual(['1', false, false])
    rerender(list({ ...none, updating: true }))
    expect(marks(row('Updates: Updating OpenAgent'))).toEqual([undefined, false, true])
    expect(row('Updates: Updating OpenAgent').querySelector('[title]')?.getAttribute('title')).toBe('Updating OpenAgent: sessions keep working meanwhile')
    // Another update out is said after it, not between OpenAgent and its sessions.
    rerender(list({ ...none, updating: true, others: [codex] }))
    expect(row('Updates: Updating OpenAgent, Codex 0.172.0 is out').querySelector('[title]')?.getAttribute('title')).toBe('Updating OpenAgent: sessions keep working meanwhile. Codex 0.172.0 is out')
    // Updated and not seen yet is the gear's dot alone: the row says what runs, and that it is the newest.
    rerender(list({ ...none, version: 'main', upToDate: true, updated: { from: 'aaaa1111aaaa', to: 'bbbb2222bbbb' } }))
    expect(marks(row('Updates: main, up to date'))).toEqual([undefined, true, false])
  })

  test("out from the gear over another page, Settings' list lights no row, and a press on any opens it, the first too", () => {
    const onEntry = vi.fn()
    render(
      <ModulesContext.Provider value={MODULES}>
        <SettingsList entry="" onEntry={onEntry} onClose={onClose} scope="p1" projects={PROJECTS as ProjectSummary[]} closed />
      </ModulesContext.Provider>,
    )
    expect(screen.getAllByRole('link').filter(b => b.getAttribute('aria-current') === 'page')).toEqual([])
    fireEvent.click(screen.getByRole('link', { name: 'Profile' }))
    fireEvent.click(screen.getByRole('link', { name: 'gemstack' }))
    expect(onEntry.mock.calls).toEqual([['profile'], ['skills', 'p1']])
  })

  test('each row and each tab is a link to its address: a plain click opens it here, a Ctrl+click or a ⌘+click is the browser\'s, a new tab', () => {
    show('', 'p1')
    const row = screen.getByRole('link', { name: 'Appearance' })
    expect(row.getAttribute('href')).toBe('/settings/appearance')
    fireEvent.click(row, { ctrlKey: true })
    fireEvent.click(row, { metaKey: true })
    expect(title()).toBe('Profile')
    fireEvent.click(row)
    expect(title()).toBe('Appearance')
    fireEvent.click(screen.getByRole('link', { name: 'gemstack' }))
    const tab = within(screen.getByRole('navigation', { name: 'gemstack settings' })).getByRole('link', { name: 'Tickets' })
    expect(tab.getAttribute('href')).toBe('/settings/tickets/p1')
    expect(screen.getByRole('link', { name: 'gemstack' }).getAttribute('href')).toBe('/settings/skills/p1')
    fireEvent.click(tab, { ctrlKey: true })
    expect(tab.getAttribute('aria-current')).toBeNull()
    fireEvent.click(tab)
    expect(tab.getAttribute('aria-current')).toBe('page')
  })

  test("a project's row opens its page: its entries are tabs, its plugins and its packages' by their order, each drawn for that project alone", async () => {
    show('', 'p1')
    fireEvent.click(screen.getByRole('link', { name: 'gemstack' }))
    expect(title()).toBe('GEgemstack')
    expect(screen.getByRole('link', { name: 'gemstack' }).getAttribute('aria-current')).toBe('page')
    // gemstack has tickets and no scheduler; every project has its skills, whose entry says it goes first, and its plugins.
    expect(tabs('gemstack')).toEqual(['Skills', 'Plugins', 'Data', 'Tickets', 'List'])
    expect(tabShown('gemstack')).toBe('Skills')
    expect(await screen.findByRole('checkbox', { name: 'tick of gemstack' })).toBeTruthy()
    fireEvent.click(screen.getByRole('link', { name: 'Tickets' }))
    expect(screen.getByText('for: gemstack')).toBeTruthy()
    fireEvent.click(screen.getByRole('link', { name: 'Data' }))
    expect(screen.getByText('The data of gemstack')).toBeTruthy()
    // The person's entries are drawn for the projects that have their package: a computer's package's for none, a project's package's for every one that has it.
    fireEvent.click(screen.getByRole('link', { name: 'Claude web' }))
    expect(title()).toBe('Claude web')
    expect(screen.getByText('for: no project')).toBeTruthy()
    fireEvent.click(screen.getByRole('link', { name: 'GitHub' }))
    expect(screen.getByText('github for: gemstack')).toBeTruthy()
  })

  test("another project's row keeps the tab shown where that project has it, else opens on its first", () => {
    show('tickets', null, 'p1')
    expect(tabShown('gemstack')).toBe('Tickets')
    fireEvent.click(screen.getByRole('link', { name: 'other' }))
    expect(tabShown('other')).toBe('Tickets')
    expect(screen.getByText('for: other')).toBeTruthy()
    fireEvent.click(screen.getByRole('link', { name: 'plain' }))
    expect(tabs('plain')).toEqual(['Skills', 'Plugins', 'Data'])
    expect(tabShown('plain')).toBe('Skills')
  })

  test("a project's entry opened for a project (Skills, from the box's menu) is that project's; with none given, the rail's pick's, else the first project's", async () => {
    const { unmount } = show('skills', 'p1', 'p2')
    expect(tabShown('other')).toBe('Skills')
    expect(await screen.findByRole('checkbox', { name: 'tick of other' })).toBeTruthy()
    unmount()
    const again = show('skills', 'p3')
    expect(await screen.findByRole('checkbox', { name: 'tick of plain' })).toBeTruthy()
    again.unmount()
    show('skills')
    expect(await screen.findByRole('checkbox', { name: 'tick of gemstack' })).toBeTruthy()
  })

  test("a project's entry opened with no project names the one it shows in its address: the pick where Settings was opened, else the first project", () => {
    const onEntry = vi.fn()
    const at = (entry: string, scope: string | null, item?: string) =>
      render(
        <ModulesContext.Provider value={MODULES}>
          <SettingsPage entry={entry} {...(item !== undefined ? { openItem: item } : {})} onEntry={onEntry} onClose={onClose} scope={scope} projects={PROJECTS as ProjectSummary[]} />
        </ModulesContext.Provider>,
      )
    at('skills', 'p3')
    expect(onEntry.mock.calls).toEqual([['skills', 'p3']])
    cleanup()
    onEntry.mockClear()
    at('skills', null)
    expect(onEntry.mock.calls).toEqual([['skills', 'p1']])
    cleanup()
    onEntry.mockClear()
    // Named already, or an entry of the person's: the address stays.
    at('skills', 'p3', 'p2')
    at('profile', 'p3')
    expect(onEntry).not.toHaveBeenCalled()
  })

  test("Plugins is every project's at `plugins`, and a project's own Plugins tab is `plugins` with the project in the address (#2846)", async () => {
    onPlugins.mockResolvedValue({ projects: [{ name: 'ask', label: 'Ask', about: 'What ask does.', on: true, differs: ['p2'] }], computer: [] })
    onProjectPlugins.mockResolvedValue([])
    show('plugins', 'p1')
    expect(title()).toBe('Plugins')
    expect(screen.queryByRole('navigation', { name: 'gemstack settings' })).toBeNull()
    // A row's press to the project that differs opens that project's tab: the same id, with the project.
    fireEvent.click(within(await screen.findByRole('region', { name: 'In every project' })).getByRole('link', { name: 'other' }))
    expect(title()).toBe('OTother')
    expect(tabShown('other')).toBe('Plugins')
    const listed = () => within(screen.getByRole('region', { name: 'You and this computer' })).getByRole('link', { name: 'Plugins' })
    expect(listed().getAttribute('aria-current')).toBeNull()
    // The list's Plugins is every project's again.
    fireEvent.click(listed())
    expect(title()).toBe('Plugins')
    expect(screen.queryByRole('navigation', { name: 'other settings' })).toBeNull()
  })

  test('a project\u2019s entry that throws breaks only itself', () => {
    show('scheduler', null, 'p2')
    expect(screen.getByText('Scheduler settings failed: boom')).toBeTruthy()
    expect(tabs('other')).toContain('Tickets')
  })

  test("a computer's package's entry about each project (projects' General) is every project's first tab, drawn for that project", async () => {
    const GENERAL: MountedView<'settings.section'> = { ...PROFILE, id: 'project', title: 'General', order: 0, project: true, View: Given, package: '@openagt/projects' }
    show('project', null, 'p2', mounted([PROFILE, GENERAL, ...MODULES.views['settings.section'].filter(section => section.id === 'skills')]))
    expect(entries('You and this computer')).not.toContain('General')
    expect(tabs('other')).toEqual(['General', 'Skills', 'Plugins'])
    expect(screen.getByText('for: other')).toBeTruthy()
    fireEvent.click(screen.getByRole('link', { name: 'plain' }))
    expect(await screen.findByText('for: plain')).toBeTruthy()
    expect(tabShown('plain')).toBe('General')
  })

  test('with no project at all there is no Projects part', () => {
    open()
    expect(screen.queryByRole('region', { name: 'Projects' })).toBeNull()
    expect(screen.queryByRole('link', { name: 'Data' })).toBeNull()
  })

  test("a package's entry of the computer's goes among the dashboard's own by its number: 50 when unsaid, after the dashboard's own at 50", () => {
    const { order: _unsaid, ...unordered } = PROFILE
    render(
      <ModulesContext.Provider value={mounted([PROFILE, { ...PROFILE, id: 'lights', title: 'Lights', order: 55, package: 'lights' }, { ...unordered, id: 'plain', title: 'Plain', package: 'plain' }])}>
        <SettingsPage entry="profile" onEntry={() => {}} onClose={onClose} scope={null} projects={[]} />
      </ModulesContext.Provider>,
    )
    expect(entries('You and this computer')).toEqual(['Profile', 'Appearance', 'Accounts', 'Team', 'Plugins', 'Plain', 'Lights', 'Updates', 'Keyboard shortcuts'])
  })

  test('opened with no entry, a computer shows the first and its address says so; a phone shows the list, whose address is none', () => {
    const onEntry = vi.fn()
    const { unmount } = render(<SettingsPage entry="" onEntry={onEntry} onClose={onClose} scope={null} projects={[]} />)
    expect(onEntry).toHaveBeenCalledWith('appearance')
    unmount()
    onEntry.mockClear()
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: true, media: query, addEventListener: () => {}, removeEventListener: () => {} }))
    render(<SettingsPage entry="" onEntry={onEntry} onClose={onClose} scope={null} projects={[]} />)
    expect(screen.getByRole('navigation', { name: 'Settings' })).toBeTruthy()
    expect(onEntry).not.toHaveBeenCalled()
  })

  test('opened, its title has the keyboard, not the first control of the entry', () => {
    show('', 'p1')
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }))
  })

  test('left, the keyboard goes back to the press that opened it', () => {
    const Page = () => {
      const [shown, setShown] = useState(false)
      return (
        <>
          <button type="button" onClick={() => setShown(true)}>
            the gear
          </button>
          <button type="button" onClick={() => setShown(false)}>
            the way out
          </button>
          {shown && <SettingsPage entry="appearance" onEntry={() => {}} onClose={() => setShown(false)} scope={null} projects={[]} />}
        </>
      )
    }
    render(<Page />)
    const gear = screen.getByRole('button', { name: 'the gear' })
    gear.focus()
    fireEvent.click(gear)
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }))
    fireEvent.click(screen.getByRole('button', { name: 'the way out' }))
    expect(document.activeElement).toBe(gear)
  })

  test('Esc does not leave it: it is a page, not a dialog (#3067)', () => {
    open()
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    expect(onClose).not.toHaveBeenCalled()
  })

  test('on a phone the list is the page until an entry is picked, an entry has a way back to it, and the list\u2019s arrow leaves Settings', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: true, media: query, addEventListener: () => {}, removeEventListener: () => {} }))
    show('')
    expect(screen.getByRole('navigation', { name: 'Settings' })).toBeTruthy()
    expect(screen.queryByRole('switch')).toBeNull()
    fireEvent.click(screen.getByRole('link', { name: 'Appearance' }))
    expect(screen.queryByRole('navigation', { name: 'Settings' })).toBeNull()
    expect(screen.getByRole('switch', { name: 'Set up OpenAgent on the Overview' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'All settings' }))
    expect(screen.getByRole('navigation', { name: 'Settings' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Close settings' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  test("on a phone a project's row opens its page, its tabs with it, and the way back is the list", () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: true, media: query, addEventListener: () => {}, removeEventListener: () => {} }))
    show('')
    fireEvent.click(screen.getByRole('link', { name: 'other' }))
    expect(screen.queryByRole('navigation', { name: 'Settings' })).toBeNull()
    expect(tabShown('other')).toBe('Skills')
    fireEvent.click(screen.getByRole('button', { name: 'All settings' }))
    expect(entries('Projects')).toEqual(['GEgemstack', 'OTother', 'PLplain'])
  })

  test('on a phone a press on the list\'s first entry opens it', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: true, media: query, addEventListener: () => {}, removeEventListener: () => {} }))
    show('')
    fireEvent.click(screen.getByRole('link', { name: 'Profile' }))
    expect(screen.queryByRole('navigation', { name: 'Settings' })).toBeNull()
    expect(screen.getByText('Your name and picture')).toBeTruthy()
  })

  test('entries are ordered by their order, 50 when unsaid, then by package name', () => {
    const a = { package: 'b-pkg', order: 10 }
    const b = { package: 'a-pkg' }
    const c = { package: 'c-pkg' }
    const d = { package: 'z-pkg', order: 60 }
    expect([d, c, b, a].sort(byMountOrder)).toEqual([a, b, c, d])
  })
})
