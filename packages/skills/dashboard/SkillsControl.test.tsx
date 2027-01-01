import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { forgetRemembered, type ModuleCallResult } from '@openagt/ui/module'
import { fakeHost, hoverTooltip, openMenu, renderWithHost } from '@openagt/ui/module/testing'
import type { UiComposerControlProps } from '@openagt/sessions/parts'
import { GearMenu, gear, linePress, loadingLines, openSetupLine } from '@openagt/sessions/parts/testing'
import { SKILLS_IN_VIEW, SkillsControl, installedKept, sessionSkills, skillPicksSaid } from './SkillsControl.js'
import type { SessionOptions } from '@openagt/sessions'
import type { SkillChoices } from './calls.js'

// The gear's Skills line, drawn in the shell's gear, its server part's answers as a test gives them.
// The plugins on in the project: ask and readability, each with its skill, and notify, with a step alone.

const PLUGINS = [
  { name: 'ask', label: 'Ask', skills: ['ask'] },
  { name: 'readability', label: 'Readability', skills: ['readability'] },
  { name: 'notify', label: 'Notify', skills: [] },
]
/** What the profiles a session may be on have of the skills, as the box hands them to its controls (`defaults`). */
const QUIET: SessionOptions = { skills: { project: 'none' } }
const LEAN: SessionOptions = { plugins: { without: ['readability'] } }
const STYLED: SessionOptions = { skills: { installed: { style: true, notes: false } } }
/** What the line picks from: no skill installed on the computer unless a test installs some. */
let choices: Omit<SkillChoices, 'installed'> & { installed?: SkillChoices['installed'] }
const answer = async (_projectId: string, name: string, _input: object): Promise<ModuleCallResult> =>
  name === 'skillChoices' ? { ok: true, output: { installed: [], ...choices } } : { ok: false, error: `no ${name} here` }
const call = vi.fn(answer)
const host = fakeHost('@openagt/skills', { call })
const say = vi.fn()

beforeEach(() => {
  choices = { always: [], plugins: PLUGINS, project: ['tickets', 'plan'] }
})
afterEach(() => {
  cleanup()
  forgetRemembered()
  localStorage.clear()
  call.mockClear()
  call.mockImplementation(answer)
  say.mockClear()
  host.openSettings.mockClear()
})

function draw({ projectId = 'p1', ...props }: Partial<Omit<UiComposerControlProps, 'projectId'>> & { projectId?: string | null } = {}) {
  const onChange = vi.fn()
  const all: UiComposerControlProps = { in: 'launcher', ...(projectId !== null ? { projectId } : {}), options: {}, defaults: {}, onChange, busy: false, say, ...props }
  const view = renderWithHost(<GearMenu lines={<SkillsControl {...all} />} />, host)
  return { onChange, view }
}
/** The menu's "Skills" row's pick, once what it says for the gear's hover counts `count`: the pick itself counts only what the chips beside it do not show (#2853). */
const counting = async (count: number): Promise<HTMLElement> => {
  await openMenu(gear())
  return await waitFor(() => {
    const pick = document.querySelector<HTMLElement>('[data-setup-line="Skills"] button[aria-haspopup]')
    const said = `${count} skill${count === 1 ? '' : 's'}`
    if (say.mock.lastCall?.[0]?.words !== said) throw new Error(`"${said}" is not said`)
    if (!pick) throw new Error('no pick in the Skills row')
    return pick
  })
}
/** A session's "Skills" row, said, once it names `said`; it says why it stays after the names. */
const naming = async (said: string): Promise<HTMLElement> => {
  await openMenu(gear())
  return await waitFor(() => {
    const names = document.querySelector<HTMLElement>('[data-setup-line="Skills"] [tabindex]')
    if (!names?.textContent!.startsWith(`${said}.`)) throw new Error(`no "Skills: ${said}" row`)
    return names
  })
}
const openCounting = async (count: number): Promise<void> => openMenu(await counting(count))
const checked = (name: string) => screen.getByRole('menuitemcheckbox', { name }).getAttribute('aria-checked')

describe("the launcher's Skills line", () => {
  test("it counts what the next session gets, the plugins' skills and the project's, and says it for the gear's hover; its list ticks each plugin on, lists the project's skills, and opens the plugins and the skills in Settings", async () => {
    draw()
    await openCounting(4)
    expect(call).toHaveBeenCalledWith('p1', 'skillChoices', {})
    expect(say).toHaveBeenLastCalledWith({ words: '4 skills' })
    expect(screen.getByText('Plugins for this session')).toBeTruthy()
    expect(['Ask', 'Readability', 'Notify', 'tickets', 'plan'].map(checked)).toEqual(['true', 'true', 'true', 'true', 'true'])
    expect(screen.getByRole('menuitemradio', { name: 'All' }).getAttribute('aria-checked')).toBe('true')
    expect(screen.queryByText('Installed skills')).toBeNull()
    // Each a link to where it goes: a plain click goes there and closes the menu; a Ctrl+click is the browser's, a new tab, and the menu stays open (#3112).
    const skills = screen.getByRole('menuitem', { name: 'Install or see skills…' })
    expect([skills.tagName, skills.getAttribute('href')]).toEqual(['A', '/settings/skills'])
    fireEvent.click(skills)
    expect(host.openSettings).toHaveBeenLastCalledWith('skills')
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    await openSetupLine('Skills')
    const plugins = screen.getByRole('menuitem', { name: 'Plugins in Settings…' })
    expect(plugins.getAttribute('href')).toBe('/settings/plugins/p1')
    fireEvent.click(plugins)
    expect(host.openSettings).toHaveBeenLastCalledWith('plugins', 'p1')
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    await openSetupLine('Skills')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Install or see skills…' }), { ctrlKey: true })
    expect(host.openSettings).toHaveBeenCalledTimes(2)
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(screen.getByRole('menuitem', { name: 'Install or see skills…' })).toBeTruthy()
  })

  test("each plugin is a chip of the row too, one press on or off", async () => {
    const { onChange } = draw({ options: { plugins: { without: ['notify'] } } })
    await counting(4)
    const chip = (name: string) => screen.getByRole('button', { name, pressed: name !== 'Notify' })
    expect(chip('Ask').getAttribute('aria-pressed')).toBe('true')
    expect(chip('Notify').getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(chip('Ask'))
    expect(onChange).toHaveBeenLastCalledWith({ plugins: { without: ['notify', 'ask'] } })
    fireEvent.click(chip('Notify'))
    expect(onChange).toHaveBeenLastCalledWith({})
  })

  test("its press counts the installed and the project's skills that are on, which no chip shows, as they are ticked and unticked; with none on it says \"More\"", async () => {
    const installed = [{ name: 'style', on: true }, { name: 'notes', on: false }]
    // "ask" is the Ask plugin's skill too: its chip shows it.
    choices = { always: ['github'], plugins: PLUGINS, project: ['tickets', 'plan', 'ask'], installed }
    const says = async (options: UiComposerControlProps['options'], count: number) => {
      draw({ options })
      const said = (await counting(count)).textContent
      cleanup()
      return said
    }
    expect(await says({}, 6)).toBe('+3 more')
    expect(await says({ skills: { installed: { style: true, notes: true } } }, 7)).toBe('+4 more')
    expect(await says({ skills: { project: ['plan'] } }, 5)).toBe('+2 more')
    // A chip pressed off changes what the session gets, not what the chips do not show.
    expect(await says({ plugins: { without: ['readability'] } }, 5)).toBe('+3 more')
    expect(await says({ skills: { project: 'none', installed: { style: false } } }, 3)).toBe('More')
  })

  test('a plugin unticked is one the session goes without, its skills with it; ticked again, it is back', async () => {
    const { onChange } = draw()
    await openCounting(4)
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Ask' }))
    expect(onChange).toHaveBeenLastCalledWith({ plugins: { without: ['ask'] } })
    cleanup()
    const again = draw({ options: { plugins: { without: ['ask', 'notify'] } } })
    await openCounting(3)
    expect([checked('Ask'), checked('Notify')]).toEqual(['false', 'false'])
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Ask' }))
    expect(again.onChange).toHaveBeenLastCalledWith({ plugins: { without: ['notify'] } })
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Notify' }))
    cleanup()
    const last = draw({ options: { plugins: { without: ['notify'] } } })
    await openCounting(4)
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Notify' }))
    expect(last.onChange).toHaveBeenLastCalledWith({})
  })

  test("the project's skills: None, All, or each; the last one unticked is None, every one ticked is All", async () => {
    const { onChange } = draw()
    await openCounting(4)
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'None' }))
    expect(onChange).toHaveBeenLastCalledWith({ skills: { project: 'none' } })
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'plan' }))
    expect(onChange).toHaveBeenLastCalledWith({ skills: { project: ['tickets'] } })
    cleanup()
    const fromOne = draw({ options: { skills: { project: ['tickets'] } } })
    await openCounting(3)
    expect(checked('plan')).toBe('false')
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'tickets' }))
    expect(fromOne.onChange).toHaveBeenLastCalledWith({ skills: { project: 'none' } })
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'plan' }))
    expect(fromOne.onChange).toHaveBeenLastCalledWith({})
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'All' }))
    expect(fromOne.onChange).toHaveBeenLastCalledWith({})
  })

  test("the session starts from its profile: the profile's picks are the line's until one is made here, and a pick back to every one is said over it; its picks are loading until they are known (#3072, #3147)", async () => {
    const { onChange } = draw({ defaults: LEAN })
    await openCounting(3)
    expect(checked('Readability')).toBe('false')
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Readability' }))
    expect(onChange).toHaveBeenLastCalledWith({ plugins: { without: [] } })
    cleanup()
    const quiet = draw({ defaults: QUIET })
    await openCounting(2)
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'All' }))
    expect(quiet.onChange).toHaveBeenLastCalledWith({ skills: { project: 'all' } })
    cleanup()
    say.mockClear()
    renderWithHost(<GearMenu lines={<SkillsControl in="launcher" projectId="p1" options={{}} onChange={() => {}} busy={false} say={say} />} />, host)
    await openMenu(gear())
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(loadingLines()).toEqual(['Skills'])
    expect(say).not.toHaveBeenCalledWith(expect.objectContaining({ words: expect.any(String) }))
  })

  test('a session with no project has the plugins alone, and nothing to set in Settings; a project with no skills yet says so', async () => {
    choices = { always: [], plugins: PLUGINS, project: [] }
    draw({ projectId: null })
    await openCounting(2)
    expect(call).toHaveBeenCalledWith('session', 'skillChoices', {})
    expect(screen.queryByText('Project skills')).toBeNull()
    expect(screen.queryByText('Plugins in Settings…')).toBeNull()
    cleanup()
    draw()
    await openCounting(2)
    expect(screen.getByText('None yet')).toBeTruthy()
    expect(screen.queryByRole('menuitemradio', { name: 'All' })).toBeNull()
  })

  test("a project with no plugin on says so, and counts the skills of its modules with no switch; a plugin's skill the project holds too is counted once", async () => {
    choices = { always: ['github'], plugins: [], project: [] }
    draw()
    await openCounting(1)
    expect(screen.getByText('None on')).toBeTruthy()
    cleanup()
    choices = { always: [], plugins: PLUGINS, project: ['ask', 'plan'] }
    draw()
    expect(await counting(3)).toBeTruthy()
  })

  test('no line, and nothing said, until what it picks from is read', async () => {
    call.mockImplementationOnce(() => new Promise(() => {}))
    draw()
    await openMenu(gear())
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(screen.queryAllByRole('menuitem')).toEqual([])
    expect(say).not.toHaveBeenCalledWith(expect.objectContaining({ words: expect.any(String) }))
  })
})

describe("a session's Skills line, said and not offered", () => {
  test('a line that names the skills the session got, opens no list, its hover saying where they come from', async () => {
    choices = { always: [], plugins: PLUGINS, project: ['tickets', 'queue'] }
    draw({ in: 'session', sessionId: 'a1', options: { plugins: { without: ['readability'] }, skills: { project: ['tickets'] } } })
    const said = await naming('ask, tickets')
    expect(call).toHaveBeenCalledWith('p1', 'skillChoices', {})
    expect(said.closest('[data-setup-line]')!.querySelector('button')).toBeNull()
    expect((await hoverTooltip(said)).textContent).toBe('This session got the skills of every enabled plugin except Readability, and the project skills tickets')
    expect(say).toHaveBeenLastCalledWith({ words: '2 skills' })
    cleanup()
    choices = { always: [], plugins: PLUGINS, project: [] }
    draw({ in: 'session', sessionId: 'a1', projectId: null, options: {} })
    expect((await hoverTooltip(await naming('ask, readability'))).textContent).toBe('This session got the skills of every enabled plugin, and no project skill')
  })

  test("a session that picked nothing got its profile's, as its record names it; one that picked got its picks", async () => {
    choices = { always: [], plugins: PLUGINS, project: ['tickets', 'queue'] }
    draw({ in: 'session', sessionId: 'a1', defaults: QUIET })
    expect((await hoverTooltip(await naming('ask, readability'))).textContent).toBe('This session got the skills of every enabled plugin, and no project skill')
    cleanup()
    draw({ in: 'session', sessionId: 'a1', defaults: QUIET, options: { skills: { project: 'all' } } })
    expect(await naming('ask, readability, tickets, queue')).toBeTruthy()
    cleanup()
    draw({ in: 'session', sessionId: 'a1', defaults: LEAN })
    expect((await hoverTooltip(await naming('ask, tickets, queue'))).textContent).toBe('This session got the skills of every enabled plugin except Readability, and every project skill')
    cleanup()
    draw({ in: 'session', sessionId: 'a1', defaults: LEAN, options: { plugins: { without: [] } } })
    expect(await naming('ask, readability, tickets, queue')).toBeTruthy()
  })

  test('a project skill named as a module\'s is named once; a session with none says so', async () => {
    choices = { always: ['github'], plugins: PLUGINS, project: ['github', 'tickets'] }
    draw({ in: 'session', sessionId: 'a1', options: {} })
    expect(await naming('github, ask, readability, tickets')).toBeTruthy()
    cleanup()
    choices = { always: [], plugins: [], project: ['tickets'] }
    draw({ in: 'session', sessionId: 'a1', options: { skills: { project: 'none' } } })
    expect(await naming('None')).toBeTruthy()
  })

  test(`past ${SKILLS_IN_VIEW}, the first are named in view and the rest open from "+N more"`, async () => {
    const project = Array.from({ length: 12 }, (_, i) => `skill-${i + 1}`)
    choices = { always: [], plugins: PLUGINS, project }
    draw({ in: 'session', sessionId: 'a1', options: {} })
    expect(await naming(['ask', 'readability', ...project.slice(0, SKILLS_IN_VIEW - 2)].join(', '))).toBeTruthy()
    const more = screen.getByRole('button', { name: '4 more skills' })
    expect(more.textContent).toBe('+4 more')
    await openMenu(more)
    expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual(project.slice(SKILLS_IN_VIEW - 2))
  })

  test("opened again after a reload, its line is whole from this browser's store, before its read answers", async () => {
    choices = { always: [], plugins: PLUGINS, project: ['tickets'] }
    draw({ in: 'session', sessionId: 'a1', options: {} })
    await naming('ask, readability, tickets')
    cleanup()
    forgetRemembered()
    call.mockImplementation(() => new Promise(() => {}))
    draw({ in: 'session', sessionId: 'a1', options: {} })
    expect(await naming('ask, readability, tickets')).toBeTruthy()
  })
})

describe("a profile's own skills, in its editor", () => {
  test("every plugin that gives sessions something, its own picks over Default's: one ticked off is left out, ticked on again is not; its project skills all or none, said for its row", async () => {
    const { onChange } = draw({ in: 'profile', projectId: null, options: { plugins: { without: ['readability'] } } })
    const line = await linePress('Skills')
    expect(call).toHaveBeenCalledWith('session', 'skillChoices', { every: true })
    expect(say).toHaveBeenLastCalledWith({ words: 'Without Readability · Every project skill' })
    // The row says the same: what is picked, not how many skills that makes.
    expect(line.textContent).toBe('Without Readability · Every project skill')
    await openMenu(line)
    expect(screen.getByText('Plugins for this agent profile')).toBeTruthy()
    expect(['Ask', 'Readability', 'Notify'].map(checked)).toEqual(['true', 'false', 'true'])
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Readability' }))
    expect(onChange).toHaveBeenLastCalledWith({})
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Ask' }))
    expect(onChange).toHaveBeenLastCalledWith({ plugins: { without: ['readability', 'ask'] } })
    // A profile is for any project: its project skills are all, none, or the ones it names.
    expect(screen.getByRole('menuitemradio', { name: 'All' }).getAttribute('aria-checked')).toBe('true')
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'None' }))
    expect(onChange).toHaveBeenLastCalledWith({ plugins: { without: ['readability'] }, skills: { project: 'none' } })
    expect(screen.queryByText('Install or see skills…')).toBeNull()
    cleanup()
    say.mockClear()
    draw({ in: 'profile', projectId: null, options: { skills: { project: ['tickets', 'plan'] } } })
    await openSetupLine('Skills')
    expect(say).toHaveBeenLastCalledWith({ words: 'The project skills tickets and plan' })
    expect(screen.getByText('Only tickets and plan')).toBeTruthy()
  })
})

test("a profile's editor starts from Default's picks where the profile has none: ticking back what Default leaves out is the profile's own pick (#3072)", async () => {
  const { onChange } = draw({ in: 'profile', projectId: null, defaults: LEAN })
  const line = await linePress('Skills')
  expect(line.textContent).toBe('Without Readability · Every project skill')
  await openMenu(line)
  expect(checked('Readability')).toBe('false')
  fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Readability' }))
  expect(onChange).toHaveBeenLastCalledWith({ plugins: { without: [] } })
})

describe('the skills installed on the computer, in the Skills line', () => {
  const INSTALLED = [{ name: 'style', on: true }, { name: 'notes', on: false }]

  test("the launcher ticks each one the next session gets, by its default under a profile that names none; a tick is written whole over the profile's, and one back to what the profile gives says nothing", async () => {
    choices = { always: [], plugins: PLUGINS, project: [], installed: INSTALLED }
    const { onChange } = draw()
    // Ask, Readability and style: notes is off by default.
    await openCounting(3)
    expect(screen.getByText('Installed skills')).toBeTruthy()
    expect(['style', 'notes'].map(checked)).toEqual(['true', 'false'])
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'notes' }))
    expect(onChange).toHaveBeenLastCalledWith({ skills: { installed: { style: true, notes: true } } })
    cleanup()
    const again = draw({ options: { skills: { installed: { style: true, notes: true }, project: 'none' } } })
    await openCounting(4)
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'notes' }))
    expect(again.onChange).toHaveBeenLastCalledWith({ skills: { project: 'none' } })
  })

  test("under a profile that names them, the line starts from the profile's picks", async () => {
    choices = { always: [], plugins: PLUGINS, project: [], installed: INSTALLED }
    const { onChange } = draw({ defaults: STYLED })
    await openCounting(3)
    expect(['style', 'notes'].map(checked)).toEqual(['true', 'false'])
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'style' }))
    expect(onChange).toHaveBeenLastCalledWith({ skills: { installed: { style: false, notes: false } } })
  })

  test("a session's row names the installed skills it got, and its hover says them", async () => {
    choices = { always: [], plugins: PLUGINS, project: [], installed: INSTALLED }
    draw({ in: 'session', sessionId: 'a1', options: { skills: { installed: { style: false, notes: true } } } })
    expect((await hoverTooltip(await naming('ask, readability, notes'))).textContent).toBe('This session got the skills of every enabled plugin, the installed skill notes, and every project skill')
  })

  test("a profile's editor keeps only what differs from each one's default, and says it for the profile's row", async () => {
    choices = { always: [], plugins: PLUGINS, project: [], installed: INSTALLED }
    const { onChange } = draw({ in: 'profile', projectId: null, options: { skills: { installed: { notes: true } } } })
    const line = await linePress('Skills')
    expect(say).toHaveBeenLastCalledWith({ words: 'Installed notes on · Every project skill' })
    await openMenu(line)
    expect(['style', 'notes'].map(checked)).toEqual(['true', 'true'])
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'style' }))
    expect(onChange).toHaveBeenLastCalledWith({ skills: { installed: { style: false, notes: true } } })
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'notes' }))
    expect(onChange).toHaveBeenLastCalledWith({})
  })
})

describe('what the picks say', () => {
  test("the skills a session gets of its modules': those of the modules with no switch, then those of each plugin it does not go without", () => {
    expect(sessionSkills({ always: [], plugins: PLUGINS }, [])).toEqual(['ask', 'readability'])
    expect(sessionSkills({ always: [], plugins: PLUGINS }, ['readability'])).toEqual(['ask'])
    expect(sessionSkills({ always: ['github'], plugins: PLUGINS }, ['ask'])).toEqual(['github', 'readability'])
  })

  test('in words, for a hover; the installed skills only where the computer has some', () => {
    const none = { plugins: [], installed: [] }
    expect(skillPicksSaid({ without: [], project: undefined, installed: undefined }, none)).toBe('the skills of every enabled plugin, and every project skill')
    expect(skillPicksSaid({ without: [], project: 'all', installed: undefined }, none)).toBe('the skills of every enabled plugin, and every project skill')
    expect(skillPicksSaid({ without: ['ask', 'tickets', 'queue'], project: 'none', installed: undefined }, { plugins: [{ name: 'ask', label: 'Ask', skills: [] }], installed: [] })).toBe('the skills of every enabled plugin except Ask, tickets and queue, and no project skill')
    expect(skillPicksSaid({ without: [], project: ['tickets', 'plan'], installed: undefined }, none)).toBe('the skills of every enabled plugin, and the project skills tickets and plan')
    const installed = [{ name: 'style', on: true }, { name: 'notes', on: false }]
    expect(skillPicksSaid({ without: [], project: undefined, installed: undefined }, { plugins: [], installed })).toBe('the skills of every enabled plugin, the installed skill style, and every project skill')
    expect(skillPicksSaid({ without: [], project: undefined, installed: { style: false } }, { plugins: [], installed })).toBe('the skills of every enabled plugin, no installed skill, and every project skill')
  })

  test("the installed skills a session gets: each its pick names on, each it does not name that is on by default", () => {
    const installed = [{ name: 'style', on: true }, { name: 'notes', on: false }, { name: 'tone', on: true }]
    expect(installedKept(installed, undefined)).toEqual(['style', 'tone'])
    expect(installedKept(installed, { notes: true, tone: false })).toEqual(['style', 'notes'])
    expect(installedKept(installed, { gone: true })).toEqual(['style', 'tone'])
  })
})
