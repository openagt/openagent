import { afterEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { forgetRemembered, usePolled } from '../lib/use-async.js'
import { pluginsAgain } from '../lib/plugins-switched.js'
import type { ProjectSummary } from '../../src/index.js'

const onPlugins = vi.hoisted(() => vi.fn())
const onProjectPlugins = vi.hoisted(() => vi.fn())
const sendSwitchPlugin = vi.hoisted(() => vi.fn())
vi.mock('../rpc/plugins.js', () => ({ onPlugins, onProjectPlugins, sendSwitchPlugin }))
const onModules = vi.hoisted(() => vi.fn())
vi.mock('../rpc/modules.js', () => ({ onModules }))
// A module's read of what the plugins give, which reads again when one is switched (a Skills count).
const onSkillChoices = vi.fn()

const { PluginsSettings, ProjectPluginsSettings } = await import('./PluginsSettings.js')
const { useModules } = await import('../lib/use-modules.js')

afterEach(() => {
  cleanup()
  forgetRemembered()
  onPlugins.mockReset()
  onProjectPlugins.mockReset()
  sendSwitchPlugin.mockReset()
  onModules.mockReset()
  onSkillChoices.mockReset()
})

const row = (name: string, on: boolean) => ({ name, label: name.charAt(0).toUpperCase() + name.slice(1), about: `What ${name} does.`, on })
const inProject = (name: string, on: boolean, everywhere = on) => ({ ...row(name, on), everywhere })
const everyProject = (name: string, on: boolean, ...differs: string[]) => ({ ...row(name, on), differs })
const PROJECTS = [{ id: 'p1', name: 'alpha' }, { id: 'p2', name: 'beta' }] as ProjectSummary[]
const onProject = vi.fn()

describe('Settings › Plugins', () => {
  test('every plugin under its group, named and said as a person reads it; a switch is every project\'s, and a row says which projects differ, each a press to its Plugins', async () => {
    onPlugins.mockResolvedValue({ projects: [everyProject('ask', true), everyProject('tickets', true, 'p2'), everyProject('queue', false, 'p1', 'p2')], computer: [row('discord', false)] })
    sendSwitchPlugin.mockResolvedValue({ ok: true })
    render(<PluginsSettings projects={PROJECTS} onProject={onProject} />)
    const projects = within(await screen.findByRole('region', { name: 'In every project' }))
    expect(projects.getAllByRole('switch').map(one => `${one.getAttribute('aria-label')} ${one.getAttribute('aria-checked')}`)).toEqual(['Ask true', 'Tickets true', 'Queue false'])
    expect(projects.getByText('What tickets does.')).toBeTruthy()
    expect(projects.getAllByRole('link').map(one => one.parentElement!.textContent)).toEqual(['BEoff inbeta', 'ALon inalpha', 'BEon inbeta'])
    expect(projects.getAllByRole('link')[0]!.getAttribute('href')).toBe('/settings/plugins/p2')
    fireEvent.click(projects.getAllByRole('link')[0]!)
    expect(onProject).toHaveBeenCalledWith('p2')
    fireEvent.click(projects.getByRole('switch', { name: 'Queue' }))
    await waitFor(() => expect(sendSwitchPlugin).toHaveBeenCalledWith('queue', true, undefined))
    expect((await projects.findByRole('status')).textContent).toBe('Saved')
    fireEvent.click(within(screen.getByRole('region', { name: 'For you and this computer' })).getByRole('switch', { name: 'Discord' }))
    await waitFor(() => expect(sendSwitchPlugin).toHaveBeenCalledWith('discord', true, undefined))
  })

  test("a project's plugins: a switch saves at once in that project, and the rows are read again; one that differs says so, and Reset has it follow every project's", async () => {
    onProjectPlugins.mockResolvedValueOnce([inProject('ask', true), inProject('tickets', true)]).mockResolvedValue([inProject('ask', true), inProject('tickets', false, true)])
    sendSwitchPlugin.mockResolvedValue({ ok: true })
    render(<ProjectPluginsSettings projectId="p1" name="alpha" />)
    expect(await screen.findByRole('region', { name: 'What is on in alpha' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Reset/ })).toBeNull()
    fireEvent.click(screen.getByRole('switch', { name: 'Tickets' }))
    await waitFor(() => expect(sendSwitchPlugin).toHaveBeenCalledWith('tickets', false, 'p1'))
    expect(await screen.findByText(/On in every project, off here/)).toBeTruthy()
    expect(screen.getByRole('switch', { name: 'Tickets' }).getAttribute('aria-checked')).toBe('false')
    fireEvent.click(screen.getByRole('button', { name: 'Reset Tickets' }))
    await waitFor(() => expect(sendSwitchPlugin).toHaveBeenLastCalledWith('tickets', true, 'p1'))
    expect(onProjectPlugins).toHaveBeenCalledWith('p1')
  })

  test("a switch is seen at once wherever the plugins' state is read: the sidebar's pages and the Overview's cards (the modules), the Skills count, every project's rows", async () => {
    onProjectPlugins.mockResolvedValue([inProject('tickets', true)])
    onPlugins.mockResolvedValue({ projects: [], computer: [row('discord', false)] })
    onModules.mockResolvedValue([])
    onSkillChoices.mockResolvedValue({ core: [], plugins: [] })
    sendSwitchPlugin.mockResolvedValue({ ok: true })
    function Page() {
      useModules()
      usePolled(() => onSkillChoices(), undefined, 30_000, [], undefined, pluginsAgain)
      return (
        <>
          <PluginsSettings projects={PROJECTS} onProject={onProject} />
          <ProjectPluginsSettings projectId="p1" name="alpha" />
        </>
      )
    }
    render(<Page />)
    const tickets = await screen.findByRole('switch', { name: 'Tickets' })
    await waitFor(() => expect(onModules).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(onSkillChoices).toHaveBeenCalledTimes(1))
    expect(onPlugins).toHaveBeenCalledTimes(1)
    fireEvent.click(tickets)
    await waitFor(() => expect(sendSwitchPlugin).toHaveBeenCalledWith('tickets', false, 'p1'))
    // Long before their next poll.
    await waitFor(() => expect(onModules).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(onSkillChoices).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(onPlugins).toHaveBeenCalledTimes(2))
  })

  test('a switch that is refused says why', async () => {
    onProjectPlugins.mockResolvedValue([inProject('tickets', false)])
    sendSwitchPlugin.mockResolvedValue({ ok: false, error: 'That project is not on this computer.' })
    render(<ProjectPluginsSettings projectId="p1" name="alpha" />)
    fireEvent.click(await screen.findByRole('switch', { name: 'Tickets' }))
    expect(await screen.findByText('That project is not on this computer.')).toBeTruthy()
    expect(screen.queryByText('Saved')).toBeNull()
  })

  test("a project of another computer's is switched there; a distribution with no plugin says so", async () => {
    onProjectPlugins.mockResolvedValue(null)
    render(<ProjectPluginsSettings projectId="p1" name="alpha" />)
    expect(await screen.findByText(/plugins are switched on the computer the project is on/)).toBeTruthy()
    cleanup()
    onPlugins.mockResolvedValue({ projects: [], computer: [] })
    render(<PluginsSettings projects={PROJECTS} onProject={onProject} />)
    expect(await screen.findByText('No plugin is installed.')).toBeTruthy()
  })
})
