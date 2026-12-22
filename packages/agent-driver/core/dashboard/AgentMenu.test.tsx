import { useState } from 'react'
import { UserRound } from 'lucide-react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { RunOptions } from '@openagt/hooks'
import { SetupRows, effortLabel, forgetRemembered, type ModuleCallResult, type UiComposerControlProps, type UiComposerIn } from '@openagt/ui/module'
import { fakeHost, openMenu, renderWithHost } from '@openagt/ui/module/testing'
import { AgentControl, AgentMenu, ModelWords, type MenuAgent } from './AgentMenu.js'

afterEach(() => {
  cleanup()
  forgetRemembered()
  localStorage.clear()
})

const LOGO = '<svg viewBox="0 0 24 24"><path d="M0 0h24v24H0z"/></svg>'

/** What the box's menu button says, one entry an icon (#2501): the model after its agent's mark, the account after a person's. */
/** The menu button's entries: the model after its agent's mark, and the account with how full it is, once read, for its ring. */
const entries = (model: string, account?: string, share?: number) => [{ words: model, logo: LOGO }, ...(account !== undefined ? [{ words: account, icon: UserRound, ...(share !== undefined ? { share } : {}) }] : [])]

const agents: MenuAgent[] = [
  { value: 'claude', label: 'Claude Code', logo: LOGO, models: [{ value: 'opus', label: 'Opus' }], unoffered: [], modelsNote: 'No models listed' },
  { value: 'codex', label: 'Codex', models: [{ value: 'gpt-5-codex', label: 'GPT-5 Codex' }], unoffered: [], modelsNote: 'No models listed' },
]

function renderMenu(over: Partial<Parameters<typeof AgentMenu>[0]> = {}) {
  const onChange = vi.fn()
  render(<AgentMenu agents={agents} driver="claude" model="opus" onChange={onChange} busy={false} {...over} />)
  return { onChange }
}

/** A mark drawn from the SVG an agent says: a mask in the text's colour. */
const isMark = (el: Element | null | undefined): boolean => el instanceof HTMLElement && el.getAttribute('aria-hidden') === 'true' && el.style.maskImage.startsWith('url("data:image/svg+xml')

describe('the model as the row under the box says it', () => {
  test("the coding agent's mark, the model's name, and how hard it thinks smaller and quieter on the line's middle, neither raised nor a badge", () => {
    const { container } = render(<ModelWords logo={LOGO} name="Opus 5.5" effort="High" />)
    expect([...container.children].map(part => part.textContent)).toEqual(['', 'Opus 5.5', 'High'])
    expect(isMark(container.firstElementChild)).toBe(true)
    expect(screen.getByText('Opus 5.5').className.split(' ')).toEqual(expect.arrayContaining(['font-medium', 'text-foreground']))
    const effort = screen.getByText('High')
    expect(effort.className.split(' ')).toEqual(expect.arrayContaining(['text-xs', 'text-muted-foreground']))
    expect(effort.tagName).toBe('SPAN')
    expect(effort.className).not.toMatch(/rounded|bg-|align-super|-translate-y/)
  })

  test('each part only when there is one: no mark, no name, no effort', () => {
    const { container, rerender } = render(<ModelWords name="Opus 5.5" />)
    expect(container.textContent).toBe('Opus 5.5')
    expect(container.childElementCount).toBe(1)
    rerender(<ModelWords />)
    expect(container.innerHTML).toBe('')
  })

  test("the menu's button says them the same way; an agent with no mark is named in words before its model", () => {
    renderMenu({ effort: { levels: ['low', 'high'], level: 'high', onChange: () => {} } })
    const trigger = screen.getByRole('button')
    expect(screen.getByText('Opus').className).toContain('font-medium')
    expect(trigger.querySelector('.text-xs')!.textContent).toBe(effortLabel('high'))
    cleanup()
    renderMenu({ driver: 'codex', model: 'gpt-5-codex' })
    expect(screen.getByText('Codex GPT-5 Codex')).toBeTruthy()
  })
})

describe('the agent and model tree (#658)', () => {
  test("the trigger shows the agent's mark and the model, and its hover names the agent", () => {
    renderMenu()
    const trigger = screen.getByRole('button')
    expect(isMark(trigger.firstElementChild)).toBe(true)
    expect(trigger.textContent).toContain('Opus')
    // The mark is the only thing naming the agent on the trigger, so its name spells it out.
    expect(trigger.getAttribute('aria-label')).toContain('Claude Code')
  })

  test('with no model picked, the trigger says "Not picked": never a mark alone', () => {
    renderMenu({ model: undefined })
    expect(screen.getByRole('button').textContent).toContain('Not picked')
  })

  test('picking a model within an agent sets both the agent and the model', () => {
    const { onChange } = renderMenu()
    fireEvent.click(screen.getByRole('button'))
    fireEvent.click(screen.getByText('Codex'))
    fireEvent.click(screen.getByText('GPT-5 Codex'))
    expect(onChange).toHaveBeenCalledWith('codex', 'gpt-5-codex')
  })

  test("each agent's submenu shows only its own models", () => {
    renderMenu({ model: '' })
    fireEvent.click(screen.getByRole('button'))
    fireEvent.click(screen.getByText('Claude Code'))
    expect(screen.getByText('Opus')).toBeTruthy()
    expect(screen.queryByText('GPT-5 Codex')).toBeNull()
  })

  test("a model the account does not offer is greyed out after a line under the agent's own, says why, and picks nothing (#2523)", () => {
    const onChange = vi.fn()
    const why = 'Codex does not offer it on ada@example.com, a free plan'
    renderMenu({ onChange, agents: [agents[0]!, { ...agents[1]!, unoffered: [{ value: 'gpt-6.2-sol', label: 'GPT-6.2-Sol', unoffered: why }] }] })
    fireEvent.click(screen.getByRole('button'))
    fireEvent.click(screen.getByText('Codex'))
    const sol = screen.getByRole('menuitem', { name: /GPT-6.2-Sol/ })
    expect(sol.getAttribute('aria-disabled')).toBe('true')
    expect(sol.getAttribute('aria-description')).toBe(why)
    fireEvent.click(sol)
    expect(onChange).not.toHaveBeenCalled()
  })

  test('with no model pinned the trigger names no model, rather than the first one (#1143), and is named for assistive tech all the same', () => {
    renderMenu({ model: '' })
    const trigger = screen.getByRole('button', { name: "Coding agent: Claude Code · Model: Not picked" })
    expect(trigger.textContent).not.toContain('Opus')
  })

  test('a model the agent does not list is named by its id, since the run is still given it', () => {
    renderMenu({ model: 'fable' })
    const trigger = screen.getByRole('button')
    expect(trigger.textContent).toContain('fable')
    expect(trigger.getAttribute('aria-label')).toContain('Model: fable')
  })

  test('an agent with no models says why in its submenu', () => {
    renderMenu({ agents: [{ value: 'claude', label: 'Claude Code', models: [], unoffered: [], modelsNote: 'Claude Code is not installed.' }] })
    fireEvent.click(screen.getByRole('button'))
    fireEvent.click(screen.getByText('Claude Code'))
    expect(screen.getByText('Claude Code is not installed.')).toBeTruthy()
  })
})

// How hard the model may think, in the same menu as the model: the levels are the agent's own, so
// the menu invents none of them and has no effort part for a model that offers none.
describe('the effort, in the model menu', () => {
  const effort = (over: Partial<{ levels: string[]; level: string; onChange: (level: string | undefined) => void }> = {}) => ({ levels: ['low', 'medium', 'high'], onChange: vi.fn(), ...over })

  test('a model that offers no level has no effort part, and its trigger names no effort', () => {
    renderMenu({ effort: effort({ levels: [] }) })
    const trigger = screen.getByRole('button')
    expect(trigger.getAttribute('aria-label')).not.toContain('Effort')
    fireEvent.click(trigger)
    expect(screen.queryByText('Effort')).toBeNull()
  })

  test("the trigger says the level after the model, and the menu lists the model's own levels under no pick, the one in force checked", () => {
    const picked = effort({ level: 'high' })
    renderMenu({ effort: picked })
    const trigger = screen.getByRole('button')
    expect(trigger.textContent).toBe('OpusHigh')
    expect(trigger.getAttribute('aria-label')).toBe('Coding agent: Claude Code · Model: Opus · Effort: High')
    fireEvent.click(trigger)
    const items = ['Not picked', 'Low', 'Medium', 'High'].map(name => screen.getByRole('menuitem', { name }))
    // The tick at the row's end, on the one in force alone.
    expect(items.map(item => item.lastElementChild!.querySelector('.lucide-check') !== null)).toEqual([false, false, false, true])
    fireEvent.click(screen.getByRole('menuitem', { name: 'Medium' }))
    expect(picked.onChange).toHaveBeenCalledWith('medium')
  })

  test('with no level picked the trigger names the model alone, and the first item clears a pick', () => {
    const picked = effort()
    renderMenu({ effort: picked })
    const trigger = screen.getByRole('button')
    expect(trigger.textContent).toBe('Opus')
    expect(trigger.getAttribute('aria-label')).toContain('Effort: Not picked')
    fireEvent.click(trigger)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Not picked' }))
    expect(picked.onChange).toHaveBeenCalledWith(undefined)
  })
})

// The control as the shell draws it under the message box, on a host whose server part answers
// what this computer has: the agents with their models, the pick for every next run, the accounts.
const OFFERED = [
  { id: 'claude-code', label: 'Claude Code', logo: LOGO, list: 'claude', models: { models: [{ id: 'opus', name: 'Opus 5.5', efforts: ['low', 'high'] }] } },
  { id: 'codex', label: 'Codex', list: 'codex', models: { models: [{ id: 'gpt-5.6', name: 'GPT-5.6' }] } },
]
/** What each agent runs where nothing is picked. */
const DEFAULTS = { 'claude-code': { model: 'opus', efforts: { opus: 'low' } }, codex: { model: 'gpt-5.6', efforts: {} } }
const LISTED = { claude: [{ name: 'This computer', who: 'Ada', own: true }, { name: 'Dani', own: false }], codex: [], notInstalled: [] }
const USED = { claude: [{ name: 'This computer', windows: [{ window: 'five_hour', percentUsed: 3 }, { window: 'seven_day', percentUsed: 22 }] }, { name: 'Dani', windows: [{ window: 'seven_day', percentUsed: 61.4 }] }], codex: [] }

function hostFor(over: Record<string, unknown> = {}) {
  const answers: Record<string, unknown> = { agents: OFFERED, picked: {}, defaults: DEFAULTS, list: LISTED, usage: USED, pick: {}, ...over }
  const callComputer = vi.fn(async (name: string, _input: object): Promise<ModuleCallResult> => (name in answers ? { ok: true, output: answers[name] } : { ok: false, error: `no ${name}` }))
  const runComputerCommand = vi.fn(async () => ({ ok: true as const, output: { ok: true } }))
  return { host: fakeHost('@openagt/agent-driver', { callComputer, runComputerCommand }), callComputer, runComputerCommand }
}

/** The control in a box, holding the options it changes, as the shell does. */
function Box({ box, start = {}, seen, say = () => {}, codingAccount }: { box: UiComposerIn; start?: RunOptions; seen?: (options: RunOptions) => void; say?: UiComposerControlProps['say']; codingAccount?: string }) {
  const [options, setOptions] = useState<RunOptions>(start)
  const control = (
    <AgentControl
      in={box}
      {...(codingAccount !== undefined ? { codingAccount } : {})}
      options={options}
      // A session's options as its record keeps them: the ones it started with.
      {...(box === 'session' ? { recorded: start } : {})}
      onChange={next => {
        setOptions(next)
        seen?.(next)
      }}
      busy={false}
      say={say}
    />
  )
  // A profile's editor draws the controls as rows of its form.
  return box === 'profile' ? <SetupRows>{control}</SetupRows> : control
}

const trigger = () => screen.findByRole('button', { name: /^Coding agent: / })

/** A row of segments of the "Agent" part, by its name, and the one it has picked. */
const segments = (name: string) => screen.getByRole('radiogroup', { name })
const pickedIn = (name: string) => within(segments(name)).getAllByRole('radio').find(radio => radio.getAttribute('aria-checked') === 'true')?.textContent

describe('the control under the message box', () => {
  test("in the launcher, rows of the menu's \"Agent\": the agent picked for every next run, its models and the model's levels, each one press; a pick is the next run's option, and every next run's on this computer", async () => {
    const { host, callComputer } = hostFor({ picked: { driver: 'codex', model: 'gpt-5.6' } })
    const seen = vi.fn()
    const say = vi.fn()
    renderWithHost(<Box box="launcher" seen={seen} say={say} />, host)
    await waitFor(() => expect(pickedIn('Coding agent')).toBe('Codex'))
    expect(pickedIn('Model')).toBe('GPT-5.6')
    // Each agent's segment leads with its mark, hidden from a screen reader; an agent that has none (Codex here) shows its word alone.
    const mark = (name: string) => within(segments('Coding agent')).getByRole('radio', { name }).querySelector('[aria-hidden]')
    expect(mark('Claude Code')?.getAttribute('style')).toContain('mask-image')
    expect(mark('Codex')).toBeNull()
    // The menu's button says the model short; its hover all of it.
    expect(say).toHaveBeenLastCalledWith({ words: 'Coding agent: Codex · Model: GPT-5.6', short: [{ words: 'GPT-5.6' }] })
    // An agent picked alone runs on the model it has where none is picked, at its level: both lit, and no pick of its own.
    fireEvent.click(within(segments('Coding agent')).getByRole('radio', { name: 'Claude Code' }))
    await waitFor(() => expect(seen).toHaveBeenLastCalledWith({ 'agent-driver': { driver: 'claude-code' } }))
    expect(callComputer).toHaveBeenCalledWith('pick', { driver: 'claude-code', restore: true })
    await waitFor(() => expect(within(segments('Model')).getAllByRole('radio').map(radio => radio.textContent)).toEqual(['Opus 5.5']))
    await waitFor(() => expect([pickedIn('Model'), pickedIn('Effort')]).toEqual(['Opus 5.5', 'Low']))
    // Nobody picked the model: the agent's default, said as such, which a new version of the agent may change.
    expect(say).toHaveBeenLastCalledWith({ words: "Coding agent: Claude Code · Model: Opus 5.5 (Claude Code's default: none picked) · Effort: Low · Account: Ada, 22% used", short: entries('Opus 5.5 Low', 'Ada', 22) })
    // The model's own levels, each real; a level picked goes with the run's options with the model in force, which is
    // then picked: a new version of the agent with another default leaves it as it is.
    expect(within(segments('Effort')).getAllByRole('radio').map(radio => radio.textContent)).toEqual(['Low', 'High'])
    fireEvent.click(within(segments('Effort')).getByRole('radio', { name: 'High' }))
    expect(seen).toHaveBeenLastCalledWith({ 'agent-driver': { driver: 'claude-code', model: 'opus', effort: 'high' } })
    await waitFor(() => expect(callComputer).toHaveBeenCalledWith('pick', { driver: 'claude-code', model: 'opus', effort: 'high' }))
    await waitFor(() => expect(say).toHaveBeenLastCalledWith({ words: 'Coding agent: Claude Code · Model: Opus 5.5 · Effort: High · Account: Ada, 22% used', short: entries('Opus 5.5 High', 'Ada', 22) }))
  })

  test("in the launcher, how much conversation the session holds (#2598): its cap, a press whose menu offers the caps, 500k where none is picked, or the model's full window; a pick is the next run's option and every next run's", async () => {
    const { host, callComputer } = hostFor({ picked: { driver: 'claude-code', model: 'opus', effort: 'high' } })
    const seen = vi.fn()
    renderWithHost(<Box box="launcher" seen={seen} />, host)
    const cap = await screen.findByRole('button', { name: /^Context cap/ })
    expect([cap.textContent, cap.hasAttribute('data-checked'), pickedIn('Context')]).toEqual(['500k', true, undefined])
    // A model whose window nobody said is offered every cap.
    await openMenu(cap)
    expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual(['200k', '500kDefault', '1M'])
    fireEvent.click(screen.getByRole('menuitem', { name: '1M' }))
    expect(seen).toHaveBeenLastCalledWith({ 'agent-driver': { driver: 'claude-code', model: 'opus', effort: 'high', context: 1_000_000 } })
    await waitFor(() => expect(callComputer).toHaveBeenCalledWith('pick', { driver: 'claude-code', model: 'opus', effort: 'high', context: 1_000_000 }))
    await waitFor(() => expect(screen.getByRole('button', { name: /^Context cap/ }).textContent).toBe('1M'))
    fireEvent.click(within(segments('Context')).getByRole('radio', { name: 'Full window' }))
    expect(seen).toHaveBeenLastCalledWith({ 'agent-driver': { driver: 'claude-code', model: 'opus', effort: 'high', context: 'full' } })
    await waitFor(() => expect(pickedIn('Context')).toBe('Full window'))
    const unlit = screen.getByRole('button', { name: /^Context cap/ })
    expect([unlit.textContent, unlit.hasAttribute('data-checked')]).toEqual(['500k', false])
  })

  test("the caps follow the model's window (#2598): the ones under it; a cap at or above it is the full window, lit, the pick kept; a model under every cap greys the press out, its hover saying why", async () => {
    const models = [
      { id: 'opus', name: 'Opus 5.5', contextWindow: 1_000_000 },
      { id: 'haiku', name: 'Haiku 4.5', contextWindow: 200_000 },
    ]
    const agents = [{ ...OFFERED[0], models: { models } }]
    const { host } = hostFor({ agents, picked: { driver: 'claude-code', model: 'opus', context: 1_000_000 } })
    renderWithHost(<Box box="launcher" />, host)
    await waitFor(() => expect(pickedIn('Context')).toBe('Full window'))
    expect(within(segments('Context')).getByRole('radio', { name: 'Full window' }).getAttribute('title')).toBe("The model's whole window, 1M tokens, before its agent compacts the conversation")
    await openMenu(screen.getByRole('button', { name: /^Context cap/ }))
    expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual(['200k', '500kDefault'])
    cleanup()
    const { host: small } = hostFor({ agents, picked: { driver: 'claude-code', model: 'haiku', context: 500_000 } })
    renderWithHost(<Box box="launcher" />, small)
    await waitFor(() => expect(pickedIn('Context')).toBe('Full window'))
    const cap = screen.getByRole('button', { name: /^Context cap/ })
    expect([cap.hasAttribute('disabled') || cap.hasAttribute('data-disabled'), cap.getAttribute('title')]).toEqual([true, 'Haiku 4.5 holds 200k: no cap under it to compact at'])
  })

  test('in a session its Context is offered (#2598): the one its record keeps, a cap the menu does not list read on the press and ticked in none; a pick goes with the next message, and says so', async () => {
    const { host } = hostFor()
    const seen = vi.fn()
    renderWithHost(<Box box="session" seen={seen} start={{ 'agent-driver': { driver: 'claude-code', model: 'opus', effort: 'high', context: 250_000 } }} />, host)
    const cap = await screen.findByRole('button', { name: /^Context cap/ })
    expect([cap.textContent, cap.hasAttribute('data-checked')]).toEqual(['250k', true])
    expect(screen.queryByText('From your next message on')).toBeNull()
    await openMenu(cap)
    expect(screen.getAllByRole('menuitem').map(item => [item.textContent, item.querySelector('svg') !== null])).toEqual([['200k', false], ['500kDefault', false], ['1M', false]])
    fireEvent.click(screen.getByRole('menuitem', { name: /500k/ }))
    expect(seen).toHaveBeenLastCalledWith({ 'agent-driver': { driver: 'claude-code', model: 'opus', effort: 'high', context: 500_000 } })
    expect(await screen.findByText('From your next message on')).toBeTruthy()
    cleanup()
    // A run from before sessions were capped holds the model's full window.
    renderWithHost(<Box box="session" start={{ 'agent-driver': { driver: 'claude-code', model: 'opus' } }} />, host)
    await waitFor(() => expect(pickedIn('Context')).toBe('Full window'))
  })

  test("in a session its model and effort are offered among its coding agent's own (#3004): the one its record names lit by either id; a pick goes with the next message, and says so; the effort goes where the new model has it", async () => {
    const models = [
      { id: 'opus', name: 'Opus 5.5', resolvedId: 'claude-opus-5-5', efforts: ['low', 'high'] },
      { id: 'fable', name: 'Fable 5.2', efforts: ['high', 'max'] },
    ]
    const { host } = hostFor({ agents: [{ ...OFFERED[0], models: { models } }, OFFERED[1]] })
    const seen = vi.fn()
    renderWithHost(<Box box="session" seen={seen} start={{ 'agent-driver': { driver: 'claude-code', model: 'claude-opus-5-5', effort: 'high' } }} />, host)
    await waitFor(() => expect([pickedIn('Model'), pickedIn('Effort')]).toEqual(['Opus 5.5', 'High']))
    // Its own agent's models alone, and the agent is said, no pick: the other could not open its conversation.
    expect(within(segments('Model')).getAllByRole('radio').map(radio => radio.textContent)).toEqual(['Opus 5.5', 'Fable 5.2'])
    expect(screen.queryByRole('radiogroup', { name: 'Coding agent' })).toBeNull()
    expect(screen.queryByText('From your next message on')).toBeNull()
    fireEvent.click(within(segments('Model')).getByRole('radio', { name: 'Fable 5.2' }))
    expect(seen).toHaveBeenLastCalledWith({ 'agent-driver': { driver: 'claude-code', model: 'fable', effort: 'high' } })
    await waitFor(() => expect(within(segments('Effort')).getAllByRole('radio').map(radio => radio.textContent)).toEqual(['High', 'Max']))
    expect(screen.getAllByText('From your next message on')).toHaveLength(1)
    // The model it runs, picked again, is no change.
    fireEvent.click(within(segments('Model')).getByRole('radio', { name: 'Opus 5.5' }))
    expect(seen).toHaveBeenLastCalledWith({ 'agent-driver': { driver: 'claude-code', model: 'claude-opus-5-5', effort: 'high' } })
    await waitFor(() => expect(screen.queryByText('From your next message on')).toBeNull())
    fireEvent.click(within(segments('Effort')).getByRole('radio', { name: 'Low' }))
    expect(seen).toHaveBeenLastCalledWith({ 'agent-driver': { driver: 'claude-code', model: 'claude-opus-5-5', effort: 'low' } })
    expect(await screen.findByText('From your next message on')).toBeTruthy()
    // A model without that level goes at its own, lit as the launcher lights it where the record says none.
    fireEvent.click(within(segments('Model')).getByRole('radio', { name: 'Fable 5.2' }))
    expect(seen).toHaveBeenLastCalledWith({ 'agent-driver': { driver: 'claude-code', model: 'fable' } })
    cleanup()
    renderWithHost(<Box box="session" start={{ 'agent-driver': { driver: 'claude-code', model: 'claude-opus-5-5' } }} />, host)
    await waitFor(() => expect([pickedIn('Model'), pickedIn('Effort')]).toEqual(['Opus 5.5', 'Low']))
  })

  test('switching back restores the model and effort into the next session options', async () => {
    const opus = { driver: 'claude-code', model: 'opus', effort: 'high' }
    const codex = { driver: 'codex', model: 'gpt-5.6', effort: 'high' }
    const { host: base } = hostFor({ picked: opus })
    const callComputer = vi.fn(async (name: string, input: object): Promise<ModuleCallResult> => {
      if (name !== 'pick') return base.callComputer(name, input)
      return { ok: true, output: (input as { driver: string }).driver === 'codex' ? codex : opus }
    })
    const seen = vi.fn()
    const say = vi.fn()
    renderWithHost(<Box box="launcher" seen={seen} say={say} />, { ...base, callComputer })
    await waitFor(() => expect(pickedIn('Effort')).toBe('High'))

    fireEvent.click(within(segments('Coding agent')).getByRole('radio', { name: 'Codex' }))
    await waitFor(() => expect(seen).toHaveBeenLastCalledWith({ 'agent-driver': codex }))
    fireEvent.click(within(segments('Coding agent')).getByRole('radio', { name: 'Claude Code' }))
    await waitFor(() => expect(seen).toHaveBeenLastCalledWith({ 'agent-driver': opus }))
    expect(callComputer).toHaveBeenCalledWith('pick', { driver: 'claude-code', restore: true })
    expect(pickedIn('Model')).toBe('Opus 5.5')
    expect(pickedIn('Effort')).toBe('High')
    expect(say).toHaveBeenLastCalledWith(expect.objectContaining({ short: entries('Opus 5.5 High', 'Ada', 22) }))
  })

  test('the models not in view are under More, whose press says the one picked of them; a pick there is as any', async () => {
    const models = ['Opus 5.5', 'Fable 5.2', 'Opus 4.8', 'Opus 4.7', 'Opus 4.6'].map(name => ({ id: name, name }))
    const { host } = hostFor({ agents: [{ ...OFFERED[0], models: { models } }], defaults: { 'claude-code': { model: 'Opus 5.5', efforts: {} } } })
    const seen = vi.fn()
    renderWithHost(<Box box="launcher" seen={seen} />, host)
    await waitFor(() => expect(pickedIn('Model')).toBe('Opus 5.5'))
    expect(within(segments('Model')).getAllByRole('radio').map(radio => radio.textContent)).toEqual(['Opus 5.5', 'Fable 5.2'])
    const more = screen.getByRole('button', { name: 'More models' })
    expect([more.textContent, more.hasAttribute('data-checked')]).toEqual(['More', false])
    await openMenu(more)
    expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual(['Opus 4.8', 'Opus 4.7', 'Opus 4.6'])
    fireEvent.click(screen.getByRole('menuitem', { name: 'Opus 4.8' }))
    expect(seen).toHaveBeenLastCalledWith({ 'agent-driver': { driver: 'claude-code', model: 'Opus 4.8' } })
    const picked = await screen.findByRole('button', { name: 'More models, Opus 4.8 picked' })
    expect([picked.textContent, picked.hasAttribute('data-checked')]).toEqual(['Opus 4.8', true])
    expect(pickedIn('Model')).toBeUndefined()
  })

  test('an agent that lists four models or fewer has them all in view and no More, two of one family too (#2523)', async () => {
    const models = [{ id: 'gpt-6-luna', name: 'GPT-6-Luna' }, { id: 'gpt-5.6-luna', name: 'GPT-5.6-Luna' }]
    const { host } = hostFor({ agents: [{ ...OFFERED[1], models: { models } }], picked: { driver: 'codex', model: 'gpt-6-luna' } })
    renderWithHost(<Box box="launcher" />, host)
    await waitFor(() => expect(pickedIn('Model')).toBe('6-Luna'))
    expect(within(segments('Model')).getAllByRole('radio').map(radio => radio.textContent)).toEqual(['6-Luna', '5.6-Luna'])
    expect(screen.queryByRole('button', { name: /^More models/ })).toBeNull()
  })

  test('an account offered fewer models than Codex ships with says how many in a grey line under the Model row; none when nothing is missing', async () => {
    const models = [{ id: 'gpt-6-luna', name: 'GPT-6-Luna' }, { id: 'gpt-5.6-luna', name: 'GPT-5.6-Luna' }]
    const shipped = [{ id: 'gpt-6.2-sol', name: 'GPT-6.2-Sol' }, ...models]
    const { host } = hostFor({ agents: [{ ...OFFERED[1], models: { models, shipped } }], picked: { driver: 'codex', model: 'gpt-6-luna' } })
    const { unmount } = renderWithHost(<Box box="launcher" />, host)
    const note = await screen.findByText('Codex offers 2 models on this account.')
    expect(note.className).toContain('text-muted-foreground')
    expect(note.closest('[data-setup-line]')!.getAttribute('data-setup-line')).toBe('Model')
    unmount()
    const { host: whole } = hostFor({ agents: [{ ...OFFERED[1], models: { models, shipped: models } }], picked: { driver: 'codex', model: 'gpt-6-luna' } })
    renderWithHost(<Box box="launcher" />, whole)
    await waitFor(() => expect(pickedIn('Model')).toBe('6-Luna'))
    expect(screen.queryByText(/offers \d+ models? on this account/)).toBeNull()
  })

  test("the models Codex ships with that the account does not offer are greyed out after its own, not hidden, their hover naming the account's email (#2523)", async () => {
    const models = [{ id: 'gpt-6-luna', name: 'GPT-6-Luna' }, { id: 'gpt-5.6-luna', name: 'GPT-5.6-Luna' }]
    const why = 'Codex does not offer it on ada@example.com, a free plan'
    const account = { name: 'Ada', email: 'ada@example.com', plan: 'free' }
    // All four fit in view: the one not offered is a greyed segment.
    const { host } = hostFor({ agents: [{ ...OFFERED[1], account, models: { models, shipped: [{ id: 'gpt-6.2-sol', name: 'GPT-6.2-Sol' }, ...models] } }], picked: { driver: 'codex', model: 'gpt-6-luna' } })
    const { unmount } = renderWithHost(<Box box="launcher" />, host)
    await waitFor(() => expect(within(segments('Model')).getAllByRole('radio').map(radio => radio.textContent)).toEqual(['6-Luna', '5.6-Luna', '6.2-Sol']))
    const sol = within(segments('Model')).getByRole('radio', { name: '6.2-Sol' })
    expect(sol.getAttribute('aria-disabled')).toBe('true')
    expect(sol.getAttribute('title')).toBe(`GPT-6.2-Sol: ${why}`)
    unmount()
    // More than fit: the account's own in view, the others greyed under More.
    const others = ['GPT-6.2-Sol', 'GPT-6.2-Astra', 'GPT-6.1 Terra'].map(name => ({ id: name.toLowerCase(), name }))
    const { host: many } = hostFor({ agents: [{ ...OFFERED[1], account, models: { models, shipped: [...others, ...models] } }], picked: { driver: 'codex', model: 'gpt-6-luna' } })
    renderWithHost(<Box box="launcher" />, many)
    await waitFor(() => expect(within(segments('Model')).getAllByRole('radio').map(radio => radio.textContent)).toEqual(['6-Luna', '5.6-Luna']))
    await openMenu(screen.getByRole('button', { name: 'More models' }))
    const items = screen.getAllByRole('menuitem')
    expect(items.map(item => item.textContent)).toEqual(['GPT-6.2-Sol', 'GPT-6.2-Astra', 'GPT-6.1 Terra'])
    expect(items.map(item => [item.getAttribute('aria-disabled'), item.getAttribute('aria-description')])).toEqual(others.map(() => ['true', why]))
    fireEvent.click(items[0]!)
    expect(screen.getAllByRole('menuitem')).toHaveLength(3)
    // Its tooltip says why, on its hover.
    fireEvent.mouseEnter(items[0]!)
    fireEvent.pointerMove(items[0]!)
    expect(await screen.findByText(why)).toBeTruthy()
  })

  test("the agent's Account row has its accounts in view, one press each with how full each is, the one its runs take first lit, and opens no list (#2797); a press puts another first, Add account opens Settings › Accounts", async () => {
    const { host, runComputerCommand } = hostFor()
    renderWithHost(<Box box="launcher" />, host)
    await waitFor(() => expect(within(segments('Account')).getAllByRole('radio').map(radio => radio.textContent)).toEqual(['Ada 22%', 'Dani 61%']))
    expect(pickedIn('Account')).toBe('Ada 22%')
    expect(screen.queryByRole('button', { name: 'Account' })).toBeNull()
    fireEvent.click(within(segments('Account')).getByRole('radio', { name: /Dani/ }))
    await waitFor(() => expect(runComputerCommand).toHaveBeenCalledWith(['use-first', 'claude', 'Dani'], 'account-rotation'))
    const add = screen.getByRole('link', { name: 'Add account' })
    expect(add.getAttribute('href')).toBe('/settings/accounts')
    fireEvent.click(add)
    expect(host.openSettings).toHaveBeenCalledWith('accounts')
  })

  test("picking another account in the launcher offers that account's models: the models are read again, as the server now asks them on it (#2523)", async () => {
    const free = [{ id: 'gpt-6-luna', name: 'GPT-6-Luna' }, { id: 'gpt-5.6-luna', name: 'GPT-5.6-Luna' }]
    const pro = [{ id: 'gpt-6.2-sol', name: 'GPT-6.2-Sol' }, ...free]
    let first = 'Free'
    const listed = () => ({ claude: [], codex: [first, first === 'Free' ? 'Pro' : 'Free'].map(name => ({ name, own: false })), notInstalled: [] })
    const base = hostFor({ picked: { driver: 'codex', model: 'gpt-6-luna' } })
    const callComputer = vi.fn((name: string, input: object): Promise<ModuleCallResult> => {
      if (name === 'agents') return Promise.resolve({ ok: true, output: [OFFERED[0], { ...OFFERED[1], models: { models: first === 'Free' ? free : pro } }] })
      if (name === 'list') return Promise.resolve({ ok: true, output: listed() })
      return base.callComputer(name, input)
    })
    const runComputerCommand = vi.fn(async (args: string[]) => {
      first = args[2]!
      return { ok: true as const, output: { ok: true } }
    })
    renderWithHost(<Box box="launcher" />, { ...base.host, callComputer, runComputerCommand })
    await waitFor(() => expect(within(segments('Model')).getAllByRole('radio').map(radio => radio.textContent)).toEqual(['6-Luna', '5.6-Luna']))
    fireEvent.click(await screen.findByRole('radio', { name: /Pro/ }))
    await waitFor(() => expect(within(segments('Model')).getAllByRole('radio').map(radio => radio.textContent)).toEqual(['6.2-Sol', '6-Luna', '5.6-Luna']))
  })

  test("the launcher's Account row checks by hand whether one said limited still is: its press asks the agent, and the row says what it found; while a limit keeps the first out, the line and the lit account name the one with room the run takes (#2762)", async () => {
    let limited = true
    const { host: base } = hostFor()
    const listed = () => ({ ...LISTED, claude: [{ ...LISTED.claude[0], ...(limited ? { limitedUntil: Date.now() + 2 * 60 * 60_000 } : {}) }, LISTED.claude[1]] })
    const callComputer = vi.fn((name: string, input: object): Promise<ModuleCallResult> => {
      if (name === 'list') return Promise.resolve({ ok: true, output: listed() })
      // The person moved to a bigger plan: the agent says the account has room again.
      if (name === 'recheck') return new Promise(resolve => setTimeout(() => ((limited = false), resolve({ ok: true, output: USED })), 20))
      return base.callComputer(name, input)
    })
    const say = vi.fn()
    renderWithHost(<Box box="launcher" say={say} />, { ...base, callComputer })
    await waitFor(() => expect(pickedIn('Account')).toBe('Dani 61%'))
    expect(say.mock.lastCall?.[0]?.words).toContain('Account: Dani, 61% used')
    expect(within(segments('Account')).getByRole('radio', { name: /Ada/ }).textContent).toBe('Ada limited')
    const press = screen.getByRole('button', { name: 'Check the accounts again' })
    fireEvent.click(press)
    await waitFor(() => expect(press.getAttribute('aria-busy')).toBe('true'))
    expect(callComputer).toHaveBeenCalledWith('recheck', {})
    await waitFor(() => expect(within(segments('Account')).getByRole('radio', { name: /Ada/ }).textContent).toBe('Ada 22%'))
    expect(press.getAttribute('aria-busy')).toBe('false')
    // Free again, the one put first is the one runs take.
    expect(pickedIn('Account')).toBe('Ada 22%')
    expect(say.mock.lastCall?.[0]?.words).toContain('Account: Ada, 22% used')
  })

  test("the launcher's line names the account its run takes, with how full it is, one account too (#2776)", async () => {
    const { host } = hostFor()
    const say = vi.fn()
    renderWithHost(<Box box="launcher" say={say} />, host)
    await waitFor(() => expect(say).toHaveBeenLastCalledWith({ words: "Coding agent: Claude Code · Model: Opus 5.5 (Claude Code's default: none picked) · Effort: Low · Account: Ada, 22% used", short: entries('Opus 5.5 Low', 'Ada', 22) }))
    cleanup()
    // One account: no other takes over at its limit, so how full it is matters all the more.
    const alone = hostFor({ list: { ...LISTED, claude: LISTED.claude.slice(0, 1) }, usage: { ...USED, claude: USED.claude.slice(0, 1) } })
    const sayAlone = vi.fn()
    renderWithHost(<Box box="launcher" say={sayAlone} />, alone.host)
    await waitFor(() => expect(pickedIn('Account')).toBe('Ada 22%'))
    await waitFor(() => expect(sayAlone).toHaveBeenLastCalledWith({ words: "Coding agent: Claude Code · Model: Opus 5.5 (Claude Code's default: none picked) · Effort: Low · Account: Ada, 22% used", short: entries('Opus 5.5 Low', 'Ada', 22) }))
  })

  test("the launcher's line comes in whole: the account with the model from the first word, not added seconds later while how full each account is still being read", async () => {
    const { host: base } = hostFor()
    // How full each account is takes seconds to read, each account's quota asked: here it never answers.
    const callComputer = vi.fn((name: string, input: object): Promise<ModuleCallResult> => (name === 'usage' ? new Promise(() => {}) : base.callComputer(name, input)))
    const say = vi.fn()
    renderWithHost(<Box box="launcher" say={say} />, { ...base, callComputer })
    await waitFor(() => expect(say).toHaveBeenLastCalledWith({ words: "Coding agent: Claude Code · Model: Opus 5.5 (Claude Code's default: none picked) · Effort: Low · Account: Ada", short: entries('Opus 5.5 Low', 'Ada') }))
    expect(say.mock.calls.flatMap(([said]) => (said ? [said.short] : []))).toEqual([entries('Opus 5.5 Low', 'Ada')])
    // Its row names the account, and says how full it is once that is read.
    await waitFor(() => expect(pickedIn('Account')).toBe('Ada'))
  })

  test("the launcher's accounts read hanging does not keep the agent from being picked: after a moment it draws the agent, model and effort without the account, and adds the account once it comes", async () => {
    const { host: base } = hostFor()
    // The list of accounts does not answer until let go.
    let answer: (result: ModuleCallResult) => void = () => {}
    const slow = new Promise<ModuleCallResult>(resolve => (answer = resolve))
    const callComputer = vi.fn((name: string, input: object): Promise<ModuleCallResult> => (name === 'list' ? slow : base.callComputer(name, input)))
    const say = vi.fn()
    renderWithHost(<Box box="launcher" say={say} />, { ...base, callComputer })
    await new Promise(resolve => setTimeout(resolve, 300))
    expect(screen.queryByRole('radiogroup', { name: 'Coding agent' })).toBeNull()
    await waitFor(() => expect(say).toHaveBeenLastCalledWith({ words: "Coding agent: Claude Code · Model: Opus 5.5 (Claude Code's default: none picked) · Effort: Low", short: entries('Opus 5.5 Low') }), { timeout: 4_000 })
    expect(screen.queryByRole('radiogroup', { name: 'Account' })).toBeNull()
    // Claude Code and Codex can be picked while the accounts are still out.
    expect(within(segments('Coding agent')).getAllByRole('radio').map(radio => radio.textContent)).toEqual(['Claude Code', 'Codex'])
    answer({ ok: true, output: LISTED })
    await waitFor(() => expect(say).toHaveBeenLastCalledWith({ words: "Coding agent: Claude Code · Model: Opus 5.5 (Claude Code's default: none picked) · Effort: Low · Account: Ada, 22% used", short: entries('Opus 5.5 Low', 'Ada', 22) }))
    await waitFor(() => expect(pickedIn('Account')).toMatch(/^Ada/))
  })

  test("the launcher's accounts read failing draws the agent, model and effort without the account", async () => {
    const { host: base } = hostFor()
    const callComputer = vi.fn((name: string, input: object): Promise<ModuleCallResult> => (name === 'list' ? Promise.resolve({ ok: false, error: 'the accounts could not be read' }) : base.callComputer(name, input)))
    const say = vi.fn()
    renderWithHost(<Box box="launcher" say={say} />, { ...base, callComputer })
    await waitFor(() => expect(say).toHaveBeenLastCalledWith({ words: "Coding agent: Claude Code · Model: Opus 5.5 (Claude Code's default: none picked) · Effort: Low", short: entries('Opus 5.5 Low') }), { timeout: 1_500 })
    expect(screen.getByRole('radiogroup', { name: 'Coding agent' })).toBeTruthy()
  })

  test('an agent whose program is not here cannot be picked, and says why; an agent with no account read has no row of accounts', async () => {
    const { host } = hostFor({ agents: [OFFERED[0], { ...OFFERED[1], models: { models: [], error: '`codex` not found', missing: true } }], list: { claude: [], codex: [{ name: 'This computer', who: 'Ada L', own: true }], notInstalled: ['codex'] } })
    renderWithHost(<Box box="launcher" />, host)
    await waitFor(() => expect(pickedIn('Coding agent')).toBe('Claude Code'))
    const codex = within(segments('Coding agent')).getByRole('radio', { name: 'Codex' })
    expect(codex.hasAttribute('data-disabled')).toBe(true)
    expect(codex.getAttribute('title')).toBe('Codex is not installed.')
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(screen.queryByRole('radiogroup', { name: 'Account' })).toBeNull()
  })

  test('in a session it says its coding agent, and the model and the effort the record keeps are lit among its picks; the button says them short', async () => {
    const { host } = hostFor()
    const say = vi.fn()
    const { container } = renderWithHost(<Box box="session" say={say} start={{ 'agent-driver': { driver: 'claude-code', model: 'opus', effort: 'high' } }} />, host)
    await waitFor(() => expect([pickedIn('Model'), pickedIn('Effort')]).toEqual(['Opus 5.5', 'High']))
    expect(screen.getByText('Claude Code').closest('button')).toBeNull()
    // The agent said with its mark before its name.
    expect(screen.getByText('Claude Code').previousElementSibling?.getAttribute('aria-hidden')).toBe('true')
    expect(say).toHaveBeenLastCalledWith({ words: 'Coding agent: Claude Code · Model: Opus 5.5 · Effort: High', short: entries('Opus 5.5 High') })
    cleanup()
    renderWithHost(<Box box="session" />, host)
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(container.textContent).toBe('')
  })

  test('a finished session says the account with the first rendering of its recorded model, and how full it is once its accounts are read (#2674)', async () => {
    const { host } = hostFor()
    const say = vi.fn()
    renderWithHost(<Box box="session" codingAccount="Dani" say={say} start={{ 'agent-driver': { driver: 'claude-code', model: 'opus', effort: 'high' } }} />, host)
    expect(await screen.findByText('Dani')).toBeTruthy()
    await waitFor(() => expect(say.mock.calls.map(([value]) => value).filter(Boolean)).toHaveLength(2))
    expect(say.mock.calls.map(([value]) => value).filter(Boolean)).toEqual([
      { words: 'Coding agent: Claude Code · Model: Opus 5.5 · Effort: High · Account: Dani', short: entries('Opus 5.5 High', 'Dani') },
      { words: 'Coding agent: Claude Code · Model: Opus 5.5 · Effort: High · Account: Dani, 61% used', short: entries('Opus 5.5 High', 'Dani', 61.4) },
    ])
  })

  test("a session on the computer's own login, its agent's one account, says it as the launcher does: by the agent's name for the person, with how full it is, on the button and in the menu (#2776)", async () => {
    const { host } = hostFor({ list: { ...LISTED, claude: LISTED.claude.slice(0, 1) }, usage: { ...USED, claude: USED.claude.slice(0, 1) } })
    const say = vi.fn()
    renderWithHost(<Box box="session" codingAccount="This computer" say={say} start={{ 'agent-driver': { driver: 'claude-code', model: 'opus', effort: 'high' } }} />, host)
    await waitFor(() => expect(say).toHaveBeenLastCalledWith({ words: 'Coding agent: Claude Code · Model: Opus 5.5 · Effort: High · Account: Ada, 22% used', short: entries('Opus 5.5 High', 'Ada', 22) }))
    expect(screen.getByText('Ada').closest('[data-setup-line]')?.textContent).toMatch(/Ada·22%/)
  })

  test("a session whose account is not on this computer's list says it without how full it is", async () => {
    const { host } = hostFor()
    const say = vi.fn()
    renderWithHost(<Box box="session" codingAccount="Suleiman" say={say} start={{ 'agent-driver': { driver: 'claude-code', model: 'opus', effort: 'high' } }} />, host)
    expect(await screen.findByText('Suleiman')).toBeTruthy()
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(say).toHaveBeenLastCalledWith({ words: 'Coding agent: Claude Code · Model: Opus 5.5 · Effort: High · Account: Suleiman', short: entries('Opus 5.5 High', 'Suleiman') })
  })

  test('in a profile it picks the profile\'s agent and its accounts: "Every account" is ticked while none is picked, ticking one leaves it, ticking it again drops the picks', async () => {
    const { host } = hostFor()
    const seen = vi.fn()
    renderWithHost(<Box box="profile" start={{ 'agent-driver': { claude: ['Dani'] } }} seen={seen} />, host)
    // A row of the profile's form: its pick says the accounts, and its list ticks them.
    const accounts = await screen.findByRole('button', { name: 'Claude Code accounts' })
    expect(accounts.textContent).toBe('Dani')
    await openMenu(accounts)
    const checked = (name: string) => screen.getByRole('menuitemcheckbox', { name }).getAttribute('aria-checked')
    await waitFor(() => expect([checked('Every Claude Code account, also new ones'), checked('Claude Code account Dani')]).toEqual(['false', 'true']))
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Every Claude Code account, also new ones' }))
    expect(seen).toHaveBeenLastCalledWith({})
    await waitFor(() => expect(accounts.textContent).toBe('Every account'))
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Claude Code account Ada' }))
    expect(seen).toHaveBeenLastCalledWith({ 'agent-driver': { claude: ['This computer'] } })
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
    // The profile's agent and model are its own, never every next run's.
    fireEvent.click(await trigger())
    fireEvent.click(screen.getByRole('menuitem', { name: /Codex/ }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'GPT-5.6' }))
    expect(seen).toHaveBeenLastCalledWith({ 'agent-driver': { claude: ['This computer'], driver: 'codex', model: 'gpt-5.6' } })
    expect(host.callComputer).not.toHaveBeenCalledWith('pick', expect.anything())
  })

  test("this computer's own login, logged out, is offered to a profile only while it is picked, and says so", async () => {
    const { host } = hostFor({ list: { claude: [{ name: 'This computer', own: true, signedOut: true }, { name: 'Dani', own: false }], codex: [], notInstalled: [] } })
    renderWithHost(<Box box="profile" />, host)
    await openMenu(await screen.findByRole('button', { name: 'Claude Code accounts' }))
    expect(await screen.findByRole('menuitemcheckbox', { name: 'Claude Code account Dani' })).toBeTruthy()
    expect(screen.queryByRole('menuitemcheckbox', { name: /This computer/ })).toBeNull()
    cleanup()
    renderWithHost(<Box box="profile" start={{ 'agent-driver': { claude: ['This computer'] } }} />, host)
    const accounts = await screen.findByRole('button', { name: 'Claude Code accounts' })
    expect(accounts.textContent).toBe('This computer, not logged in')
    await openMenu(accounts)
    expect((await screen.findByRole('menuitemcheckbox', { name: 'Claude Code account This computer, not logged in' })).getAttribute('aria-checked')).toBe('true')
    expect(within(document.body).getByRole('menuitemcheckbox', { name: 'Claude Code account Dani' })).toBeTruthy()
  })
})
