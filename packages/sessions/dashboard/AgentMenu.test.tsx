import { useState } from 'react'
import { UserRound } from 'lucide-react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { AgentDriverOptions, ProfileAgentOptions, SessionOptions } from '../src/session-options.js'
import { forgetRemembered, type ModuleCallResult } from '@openagt/ui/module'
import { fakeHost, openMenu, renderWithHost } from '@openagt/ui/module/testing'
import { SetupRows, type UiComposerControlProps, type UiComposerIn } from '@openagt/sessions/parts'
import { loadingLines } from '@openagt/sessions/parts/testing'
import { AgentControl, ModelWords } from './AgentMenu.js'

afterEach(() => {
  cleanup()
  forgetRemembered()
  localStorage.clear()
})

const LOGO = '<svg viewBox="0 0 24 24"><path d="M0 0h24v24H0z"/></svg>'

/** What the box's menu button says, one entry an icon (#2501): the model after its agent's mark, the account after a person's. */
/** The menu button's entries: the model after its agent's mark, and the account with how full it is, once read, for its ring. */
const entries = (model: string, account?: string, share?: number) => [{ words: model, logo: LOGO }, ...(account !== undefined ? [{ words: account, icon: UserRound, ...(share !== undefined ? { share } : {}) }] : [])]

/** A mark drawn from the SVG an agent says: a mask in the text's colour. */
const isMark = (el: Element | null | undefined): boolean => el instanceof HTMLElement && el.getAttribute('aria-hidden') === 'true' && el.style.maskImage.startsWith('url("data:image/svg+xml')

describe('the model as the row under the box says it', () => {
  test("the agent provider's mark, the model's name, and how hard it thinks smaller and quieter on the line's middle, neither raised nor a badge", () => {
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
})

// The control as the shell draws it under the message box, on a host whose server part answers
// what this computer has: the agents with their models, and their accounts.
const OFFERED = [
  { id: 'claude-code', label: 'Claude Code', logo: LOGO, list: 'claude', models: { models: [{ id: 'opus', name: 'Opus 5.5', efforts: [{ id: 'low', description: 'Quick, straightforward implementation' }, { id: 'high' }] }] } },
  { id: 'codex', label: 'Codex', list: 'codex', models: { models: [{ id: 'gpt-5.6', name: 'GPT-5.6' }] } },
]
/** What each agent runs where nothing is picked. */
const DEFAULTS = { 'claude-code': { model: 'opus', efforts: { opus: 'low' } }, codex: { model: 'gpt-5.6', efforts: {} } }
const LISTED = { claude: [{ name: 'This computer', who: 'Ada', own: true }, { name: 'Dani', own: false }], codex: [], notInstalled: [] }
const USED = { claude: [{ name: 'This computer', windows: [{ window: 'five_hour', percentUsed: 3 }, { window: 'seven_day', percentUsed: 22 }] }, { name: 'Dani', windows: [{ window: 'seven_day', percentUsed: 61.4 }] }], codex: [] }

function hostFor(over: Record<string, unknown> = {}) {
  const answers: Record<string, unknown> = { agents: OFFERED, defaults: DEFAULTS, list: LISTED, usage: USED, ...over }
  const callComputer = vi.fn(async (name: string, _input: object): Promise<ModuleCallResult> => (name in answers ? { ok: true, output: answers[name] } : { ok: false, error: `no ${name}` }))
  return { host: fakeHost('@openagt/sessions', { callComputer }), callComputer }
}

/** The control in a box, holding the options it changes, as the shell does. */
function Box({ box, start = {}, defaults = {}, seen, say = () => {}, codingAccount }: { box: UiComposerIn; start?: SessionOptions; /** What the session's profile has, Default's in a profile's editor. */ defaults?: SessionOptions | undefined; seen?: (options: SessionOptions) => void; say?: UiComposerControlProps['say']; codingAccount?: string }) {
  const [options, setOptions] = useState<SessionOptions>(start)
  const control = (
    <AgentControl
      in={box}
      {...(codingAccount !== undefined ? { codingAccount } : {})}
      options={options}
      defaults={defaults}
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

/** A profile's options of the agent providers, as the box hands them to its controls. */
const profile = (slice: ProfileAgentOptions): SessionOptions => ({ 'agent-driver': slice })

/** A profile whose sessions start on one agent provider, at a model and an effort. */
const on = ({ driver, model, effort, context }: { driver: string } & Pick<AgentDriverOptions, 'model' | 'effort' | 'context'>): SessionOptions =>
  profile({ driver, ...(context !== undefined ? { context } : {}), agents: { [driver]: { ...(model !== undefined ? { model } : {}), ...(effort !== undefined ? { effort } : {}) } } })

/** The control while what its session's profile has is still being read. */
const Unread = ({ say }: Pick<UiComposerControlProps, 'say'>) => <AgentControl in="launcher" options={{}} onChange={() => {}} busy={false} say={say} />

/** A row of segments of the "Agent" part, by its name, and the one it has picked. */
const segments = (name: string) => screen.getByRole('radiogroup', { name })
const pickedIn = (name: string) => within(segments(name)).getAllByRole('radio').find(radio => radio.getAttribute('aria-checked') === 'true')?.textContent

describe('the control under the message box', () => {
  test("in the launcher, rows of the menu's \"Agent\": the agent its profile is on, its models and the model's levels, each one press; a pick is this session's alone, nothing saved for a later one (#3072)", async () => {
    const { host, callComputer } = hostFor()
    const seen = vi.fn()
    const say = vi.fn()
    renderWithHost(<Box box="launcher" defaults={on({ driver: 'codex', model: 'gpt-5.6' })} seen={seen} say={say} />, host)
    await waitFor(() => expect(pickedIn('Agent provider')).toBe('Codex'))
    expect(pickedIn('Model')).toBe('GPT-5.6')
    // Each agent's segment leads with its mark, hidden from a screen reader; an agent that has none (Codex here) shows its word alone.
    const mark = (name: string) => within(segments('Agent provider')).getByRole('radio', { name }).querySelector('[aria-hidden]')
    expect(mark('Claude Code')?.getAttribute('style')).toContain('mask-image')
    expect(mark('Codex')).toBeNull()
    // The menu's button says the model short; its hover all of it.
    expect(say).toHaveBeenLastCalledWith({ words: 'Agent provider: Codex · Model: GPT-5.6', short: [{ words: 'GPT-5.6' }] })
    // An agent picked alone runs on the model it has where none is picked, at its level: both lit, and no pick of its own.
    fireEvent.click(within(segments('Agent provider')).getByRole('radio', { name: 'Claude Code' }))
    await waitFor(() => expect(seen).toHaveBeenLastCalledWith({ 'agent-driver': { driver: 'claude-code' } }))
    await waitFor(() => expect(within(segments('Model')).getAllByRole('radio').map(radio => radio.textContent)).toEqual(['Opus 5.5']))
    await waitFor(() => expect([pickedIn('Model'), pickedIn('Effort')]).toEqual(['Opus 5.5', 'Low']))
    // Nobody picked the model: the agent's default, said as such, which a new version of the agent may change.
    expect(say).toHaveBeenLastCalledWith({ words: "Agent provider: Claude Code · Model: Opus 5.5 (Claude Code's default) · Effort: Low · Account: Ada, 78% left", short: entries('Opus 5.5 Low', 'Ada', 22) })
    // The model's own levels, each real; a level picked goes with the session's options with the model in force, which is
    // then picked: a new version of the agent with another default leaves it as it is.
    expect(within(segments('Effort')).getAllByRole('radio').map(radio => radio.textContent)).toEqual(['Low', 'High'])
    // A level's hover says what the agent says of it, and nothing for one it does not describe.
    expect(within(segments('Effort')).getAllByRole('radio').map(radio => radio.getAttribute('aria-description'))).toEqual(['Quick, straightforward implementation', null])
    fireEvent.click(within(segments('Effort')).getByRole('radio', { name: 'High' }))
    expect(seen).toHaveBeenLastCalledWith({ 'agent-driver': { driver: 'claude-code', model: 'opus', effort: 'high' } })
    await waitFor(() => expect(say).toHaveBeenLastCalledWith({ words: 'Agent provider: Claude Code · Model: Opus 5.5 · Effort: High · Account: Ada, 78% left', short: entries('Opus 5.5 High', 'Ada', 22) }))
    // Back on the profile's agent, nothing of it is the session's own.
    fireEvent.click(within(segments('Agent provider')).getByRole('radio', { name: 'Codex' }))
    expect(seen).toHaveBeenLastCalledWith({})
    await waitFor(() => expect(pickedIn('Model')).toBe('GPT-5.6'))
    expect(new Set(callComputer.mock.calls.map(([name]) => name))).toEqual(new Set(['agents', 'defaults', 'list', 'usage']))
  })

  test('nothing is drawn, nor said, before what the session starts with is known: a default that is not one would be a lie', async () => {
    const { host } = hostFor()
    const say = vi.fn()
    const { container } = renderWithHost(<Unread say={say} />, host)
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(container.querySelector('[role="radiogroup"]')).toBeNull()
    expect(say).not.toHaveBeenCalledWith(expect.objectContaining({ words: expect.any(String) }))
  })

  test('a model the agent does not list is said by its id, since the session is still given it, and no segment is lit; an agent that could not list its models says why in their place (#1143)', async () => {
    const { host } = hostFor()
    const say = vi.fn()
    renderWithHost(<Box box="launcher" defaults={on({ driver: 'claude-code', model: 'fable' })} say={say} />, host)
    await waitFor(() => expect(say.mock.lastCall?.[0]?.words).toContain('Model: fable'))
    expect(pickedIn('Model')).toBeUndefined()
    // A model that offers no level has no Effort row.
    expect(screen.queryByRole('radiogroup', { name: 'Effort' })).toBeNull()
    cleanup()
    const { host: out } = hostFor({ agents: [OFFERED[0], { ...OFFERED[1], models: { models: [], error: 'not logged in' } }] })
    renderWithHost(<Box box="launcher" defaults={on({ driver: 'codex' })} />, out)
    expect((await screen.findByText('not logged in')).closest('[data-setup-line]')!.getAttribute('data-setup-line')).toBe('Model')
    expect(screen.queryByRole('radiogroup', { name: 'Model' })).toBeNull()
  })

  test('an agent whose sessions always hold the full window is offered no cap', async () => {
    const uncapped = { id: 'opencode', label: 'OpenCode', fullWindowOnly: true, models: { models: [{ id: 'openai/gpt-5.5', name: 'OpenAI / GPT-5.5' }] } }
    const { host } = hostFor({ agents: [...OFFERED, uncapped], defaults: { ...DEFAULTS, opencode: { model: 'openai/gpt-5.5', efforts: {} } } })
    renderWithHost(<Box box="launcher" defaults={on({ driver: 'opencode' })} />, host)
    await waitFor(() => expect(pickedIn('Model')).toBe('OpenAI / GPT-5.5'))
    expect(screen.queryByRole('radiogroup', { name: 'Context' })).toBeNull()
    fireEvent.click(within(segments('Agent provider')).getByRole('radio', { name: 'Codex' }))
    await waitFor(() => expect(screen.getByRole('radiogroup', { name: 'Context' })).toBeTruthy())
  })

  test("in the launcher, how much conversation the session holds (#2598): its cap, a press whose menu offers the caps, 500k where none is picked, or the model's full window; a pick is this session's option", async () => {
    const { host } = hostFor()
    const seen = vi.fn()
    renderWithHost(<Box box="launcher" defaults={on({ driver: 'claude-code', model: 'opus', effort: 'high' })} seen={seen} />, host)
    const cap = await screen.findByRole('button', { name: /^Context size/ })
    expect([cap.textContent, cap.hasAttribute('data-checked'), pickedIn('Context')]).toEqual(['500k', true, undefined])
    // A model whose window nobody said is offered every cap.
    await openMenu(cap)
    expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual(['200k', '500kDefault', '1M'])
    fireEvent.click(screen.getByRole('menuitem', { name: '1M' }))
    expect(seen).toHaveBeenLastCalledWith({ 'agent-driver': { driver: 'claude-code', model: 'opus', effort: 'high', context: 1_000_000 } })
    await waitFor(() => expect(screen.getByRole('button', { name: /^Context size/ }).textContent).toBe('1M'))
    fireEvent.click(within(segments('Context')).getByRole('radio', { name: 'Full window' }))
    expect(seen).toHaveBeenLastCalledWith({ 'agent-driver': { driver: 'claude-code', model: 'opus', effort: 'high', context: 'full' } })
    await waitFor(() => expect(pickedIn('Context')).toBe('Full window'))
    const unlit = screen.getByRole('button', { name: /^Context size/ })
    expect([unlit.textContent, unlit.hasAttribute('data-checked')]).toEqual(['500k', false])
  })

  test("the caps follow the model's window (#2598): the ones under it; a cap at or above it is the full window, lit, the pick kept; a model under every cap greys the press out, its hover saying why", async () => {
    const models = [
      { id: 'opus', name: 'Opus 5.5', contextWindow: 1_000_000 },
      { id: 'haiku', name: 'Haiku 4.5', contextWindow: 200_000 },
    ]
    const agents = [{ ...OFFERED[0], models: { models } }]
    const { host } = hostFor({ agents })
    renderWithHost(<Box box="launcher" defaults={on({ driver: 'claude-code', model: 'opus', context: 1_000_000 })} />, host)
    await waitFor(() => expect(pickedIn('Context')).toBe('Full window'))
    expect(within(segments('Context')).getByRole('radio', { name: 'Full window' }).getAttribute('aria-description')).toBe("Uses the model's whole context window (1M tokens) before the agent compacts the conversation")
    await openMenu(screen.getByRole('button', { name: /^Context size/ }))
    expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual(['200k', '500kDefault'])
    cleanup()
    const { host: small } = hostFor({ agents })
    renderWithHost(<Box box="launcher" defaults={on({ driver: 'claude-code', model: 'haiku', context: 500_000 })} />, small)
    await waitFor(() => expect(pickedIn('Context')).toBe('Full window'))
    const cap = screen.getByRole('button', { name: /^Context size/ })
    expect([cap.hasAttribute('disabled') || cap.hasAttribute('data-disabled'), cap.getAttribute('title')]).toEqual([true, 'Haiku 4.5 holds only 200k tokens: there is no smaller size to pick'])
  })

  test('in a session its Context is offered (#2598): the one its record keeps, a cap the menu does not list read on the press and ticked in none; a pick goes with the next message, and says so', async () => {
    const { host } = hostFor()
    const seen = vi.fn()
    renderWithHost(<Box box="session" seen={seen} start={{ 'agent-driver': { driver: 'claude-code', model: 'opus', effort: 'high', context: 250_000 } }} />, host)
    const cap = await screen.findByRole('button', { name: /^Context size/ })
    expect([cap.textContent, cap.hasAttribute('data-checked')]).toEqual(['250k', true])
    expect(screen.queryByText('From your next message on')).toBeNull()
    await openMenu(cap)
    expect(screen.getAllByRole('menuitem').map(item => [item.textContent, item.querySelector('svg') !== null])).toEqual([['200k', false], ['500kDefault', false], ['1M', false]])
    fireEvent.click(screen.getByRole('menuitem', { name: /500k/ }))
    expect(seen).toHaveBeenLastCalledWith({ 'agent-driver': { driver: 'claude-code', model: 'opus', effort: 'high', context: 500_000 } })
    expect(await screen.findByText('From your next message on')).toBeTruthy()
    cleanup()
    // A session from before sessions were capped holds the model's full window.
    renderWithHost(<Box box="session" start={{ 'agent-driver': { driver: 'claude-code', model: 'opus' } }} />, host)
    await waitFor(() => expect(pickedIn('Context')).toBe('Full window'))
  })

  test("in a session its model and effort are offered among its agent provider's own (#3004): the one its record names lit by either id; a pick goes with the next message, and says so; the effort goes where the new model has it", async () => {
    const models = [
      { id: 'opus', name: 'Opus 5.5', resolvedId: 'claude-opus-5-5', efforts: [{ id: 'low' }, { id: 'high' }] },
      { id: 'fable', name: 'Fable 5.2', efforts: [{ id: 'high' }, { id: 'max' }] },
    ]
    const { host } = hostFor({ agents: [{ ...OFFERED[0], models: { models } }, OFFERED[1]] })
    const seen = vi.fn()
    renderWithHost(<Box box="session" seen={seen} start={{ 'agent-driver': { driver: 'claude-code', model: 'claude-opus-5-5', effort: 'high' } }} />, host)
    await waitFor(() => expect([pickedIn('Model'), pickedIn('Effort')]).toEqual(['Opus 5.5', 'High']))
    // Its own agent's models alone, and the agent is said, no pick: the other could not open its conversation.
    expect(within(segments('Model')).getAllByRole('radio').map(radio => radio.textContent)).toEqual(['Opus 5.5', 'Fable 5.2'])
    expect(screen.queryByRole('radiogroup', { name: 'Agent provider' })).toBeNull()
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

  test("switching back to the profile's agent is back on the profile's model and effort, with no pick of the session's own", async () => {
    const { host } = hostFor()
    const seen = vi.fn()
    const say = vi.fn()
    renderWithHost(<Box box="launcher" defaults={on({ driver: 'claude-code', model: 'opus', effort: 'high' })} seen={seen} say={say} />, host)
    await waitFor(() => expect(pickedIn('Effort')).toBe('High'))
    fireEvent.click(within(segments('Agent provider')).getByRole('radio', { name: 'Codex' }))
    // Codex's own default, never Claude Code's model on it.
    expect(seen).toHaveBeenLastCalledWith({ 'agent-driver': { driver: 'codex' } })
    await waitFor(() => expect(pickedIn('Model')).toBe('GPT-5.6'))
    fireEvent.click(within(segments('Agent provider')).getByRole('radio', { name: 'Claude Code' }))
    expect(seen).toHaveBeenLastCalledWith({})
    await waitFor(() => expect([pickedIn('Model'), pickedIn('Effort')]).toEqual(['Opus 5.5', 'High']))
    expect(say).toHaveBeenLastCalledWith(expect.objectContaining({ short: entries('Opus 5.5 High', 'Ada', 22) }))
  })

  test("a session switched to another agent provider is on what its profile has that one start on (#3232)", async () => {
    const codex = { ...OFFERED[1], models: { models: [{ id: 'sol', name: 'Sol' }, { id: 'astra', name: 'Astra', efforts: [{ id: 'low' }, { id: 'high' }] }] } }
    const { host } = hostFor({ agents: [OFFERED[0], codex], defaults: { ...DEFAULTS, codex: { model: 'sol', efforts: {} } } })
    const seen = vi.fn()
    renderWithHost(<Box box="launcher" defaults={profile({ driver: 'claude-code', agents: { codex: { model: 'astra', effort: 'high' } } })} seen={seen} />, host)
    await waitFor(() => expect(pickedIn('Model')).toBe('Opus 5.5'))
    fireEvent.click(within(segments('Agent provider')).getByRole('radio', { name: 'Codex' }))
    expect(seen).toHaveBeenLastCalledWith({ 'agent-driver': { driver: 'codex' } })
    await waitFor(() => expect([pickedIn('Model'), pickedIn('Effort')]).toEqual(['Astra', 'High']))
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
    const { host } = hostFor({ agents: [{ ...OFFERED[1], models: { models } }] })
    renderWithHost(<Box box="launcher" defaults={on({ driver: 'codex', model: 'gpt-6-luna' })} />, host)
    await waitFor(() => expect(pickedIn('Model')).toBe('6-Luna'))
    expect(within(segments('Model')).getAllByRole('radio').map(radio => radio.textContent)).toEqual(['6-Luna', '5.6-Luna'])
    expect(screen.queryByRole('button', { name: /^More models/ })).toBeNull()
  })

  test('an account offered fewer models than Codex ships with says how many in a grey line under the Model row; none when nothing is missing', async () => {
    const models = [{ id: 'gpt-6-luna', name: 'GPT-6-Luna' }, { id: 'gpt-5.6-luna', name: 'GPT-5.6-Luna' }]
    const shipped = [{ id: 'gpt-6.2-sol', name: 'GPT-6.2-Sol' }, ...models]
    const { host } = hostFor({ agents: [{ ...OFFERED[1], models: { models, shipped } }] })
    const { unmount } = renderWithHost(<Box box="launcher" defaults={on({ driver: 'codex', model: 'gpt-6-luna' })} />, host)
    const note = await screen.findByText('Codex offers 2 models on this account.')
    expect(note.className).toContain('text-muted-foreground')
    expect(note.closest('[data-setup-line]')!.getAttribute('data-setup-line')).toBe('Model')
    unmount()
    const { host: whole } = hostFor({ agents: [{ ...OFFERED[1], models: { models, shipped: models } }] })
    renderWithHost(<Box box="launcher" defaults={on({ driver: 'codex', model: 'gpt-6-luna' })} />, whole)
    await waitFor(() => expect(pickedIn('Model')).toBe('6-Luna'))
    expect(screen.queryByText(/offers \d+ models? on this account/)).toBeNull()
  })

  test("the models Codex ships with that the account does not offer are greyed out after its own, not hidden, their hover naming the account's email (#2523)", async () => {
    const models = [{ id: 'gpt-6-luna', name: 'GPT-6-Luna' }, { id: 'gpt-5.6-luna', name: 'GPT-5.6-Luna' }]
    const why = 'Codex does not offer it on ada@example.com, a free plan'
    const account = { name: 'Ada', email: 'ada@example.com', plan: 'free' }
    // All four fit in view: the one not offered is a greyed segment.
    const { host } = hostFor({ agents: [{ ...OFFERED[1], account, models: { models, shipped: [{ id: 'gpt-6.2-sol', name: 'GPT-6.2-Sol' }, ...models] } }] })
    const { unmount } = renderWithHost(<Box box="launcher" defaults={on({ driver: 'codex', model: 'gpt-6-luna' })} />, host)
    await waitFor(() => expect(within(segments('Model')).getAllByRole('radio').map(radio => radio.textContent)).toEqual(['6-Luna', '5.6-Luna', '6.2-Sol']))
    const sol = within(segments('Model')).getByRole('radio', { name: '6.2-Sol' })
    expect(sol.getAttribute('aria-disabled')).toBe('true')
    expect(sol.getAttribute('aria-description')).toBe(`GPT-6.2-Sol: ${why}`)
    unmount()
    // More than fit: the account's own in view, the others greyed under More.
    const others = ['GPT-6.2-Sol', 'GPT-6.2-Astra', 'GPT-6.1 Terra'].map(name => ({ id: name.toLowerCase(), name }))
    const { host: many } = hostFor({ agents: [{ ...OFFERED[1], account, models: { models, shipped: [...others, ...models] } }] })
    renderWithHost(<Box box="launcher" defaults={on({ driver: 'codex', model: 'gpt-6-luna' })} />, many)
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

  test("the agent's Account row has its accounts in view, one press each with how full each is, `Automatic` before them, lit while none is picked, and opens no list (#2797); a press picks another for this session (#3072), Add account opens Settings › Accounts", async () => {
    const { host, callComputer } = hostFor()
    const seen = vi.fn()
    const say = vi.fn()
    renderWithHost(<Box box="launcher" seen={seen} say={say} />, host)
    await waitFor(() => expect(within(segments('Account')).getAllByRole('radio').map(radio => radio.textContent)).toEqual(['Automatic', 'Ada, 78% left', 'Dani, 39% left']))
    expect(pickedIn('Account')).toBe('Automatic')
    expect(within(segments('Account')).getByRole('radio', { name: 'Automatic' }).getAttribute('aria-description')).toBe('The account that resets first: Ada now')
    expect(screen.queryByRole('button', { name: 'Account' })).toBeNull()
    fireEvent.click(within(segments('Account')).getByRole('radio', { name: /Dani/ }))
    expect(seen).toHaveBeenLastCalledWith({ 'agent-driver': { driver: 'claude-code', account: 'Dani' } })
    await waitFor(() => expect(pickedIn('Account')).toBe('Dani, 39% left'))
    expect(say.mock.lastCall?.[0]?.words).toContain('Account: Dani, 39% left')
    // This computer's order is left as it is: no change is asked.
    expect(callComputer.mock.calls.some(([name]) => name === 'changeAccounts')).toBe(false)
    const add = screen.getByRole('link', { name: 'Add account' })
    expect(add.getAttribute('href')).toBe('/settings/accounts')
    fireEvent.click(add)
    expect(host.openSettings).toHaveBeenCalledWith('accounts')
  })

  test("`Automatic` undoes the account picked, the profile's too: the session starts on the one that resets first, whichever the Default profile starts on (#3418)", async () => {
    // The server says which one the Default profile picks, in the place it has by its reset.
    const { host } = hostFor({ list: { ...LISTED, claude: [LISTED.claude[0], { ...LISTED.claude[1], picked: true }] } })
    const seen = vi.fn()
    const say = vi.fn()
    const press = (name: RegExp | string) => fireEvent.click(within(segments('Account')).getByRole('radio', { name }))
    renderWithHost(<Box box="launcher" defaults={profile({ driver: 'claude-code', agents: { 'claude-code': { account: 'Dani' } } })} seen={seen} say={say} />, host)
    await waitFor(() => expect(pickedIn('Account')).toBe('Dani, 39% left'))
    press('Automatic')
    expect(seen).toHaveBeenLastCalledWith({ 'agent-driver': { driver: 'claude-code', account: '' } })
    await waitFor(() => expect(pickedIn('Account')).toBe('Automatic'))
    expect(say.mock.lastCall?.[0]?.words).toContain('Account: Ada, 78% left')
    cleanup()
    // With no pick beneath it, it is no pick.
    renderWithHost(<Box box="launcher" seen={seen} />, host)
    await waitFor(() => expect(pickedIn('Account')).toBe('Automatic'))
    press(/Dani/)
    await waitFor(() => expect(pickedIn('Account')).toBe('Dani, 39% left'))
    press('Automatic')
    expect(seen).toHaveBeenLastCalledWith({ 'agent-driver': { driver: 'claude-code' } })
    cleanup()
    // In a profile's editor, over Default's.
    renderWithHost(<Box box="profile" defaults={profile({ agents: { 'claude-code': { account: 'Dani' } } })} seen={seen} />, host)
    await waitFor(() => expect(pickedIn('Account')).toBe('Dani, 39% left'))
    press('Automatic')
    expect(seen).toHaveBeenLastCalledWith(profile({ agents: { 'claude-code': { account: '' } } }))
    await waitFor(() => expect(pickedIn('Account')).toBe('Automatic'))
  })

  // An agent whose account holds a login at each of several providers.
  const OPENCODE = { id: 'opencode', label: 'OpenCode', list: 'opencode', fullWindowOnly: true, models: { models: [{ id: 'openai/gpt-5.6', name: 'GPT-5.6' }, { id: 'github-copilot/opus', name: 'Opus' }] } }
  const openCode = (...accounts: object[]) => ({ agents: [...OFFERED, OPENCODE], defaults: { ...DEFAULTS, opencode: { model: 'openai/gpt-5.6', efforts: {} } }, list: { ...LISTED, opencode: [{ name: 'This computer', own: true }, ...accounts], ofProviders: ['opencode'] } })
  const inHours = (hours: number) => Date.now() + hours * 3_600_000 + 1_000

  test('with OpenCode, "This computer" is lit in the Account row while none is picked, alone too, and the row says which logins pay (#3462)', async () => {
    const alone = hostFor(openCode())
    const { unmount } = renderWithHost(<Box box="launcher" defaults={on({ driver: 'opencode' })} />, alone.host)
    await waitFor(() => expect(pickedIn('Account')).toBe('This computer'))
    expect(screen.getByText('This computer: the free models only, no login')).toBeTruthy()
    unmount()
    forgetRemembered()
    const seen = vi.fn()
    const two = hostFor(openCode({ name: 'Rom', own: false, signedInAs: { logins: [{ provider: 'openai', name: 'ChatGPT', plan: 'plus', email: 'rom@example.com' }, { provider: 'github-copilot', name: 'GitHub Copilot' }] } }))
    renderWithHost(<Box box="launcher" defaults={on({ driver: 'opencode' })} seen={seen} />, two.host)
    await waitFor(() => expect(within(segments('Account')).getAllByRole('radio').map(radio => radio.textContent)).toEqual(['This computer', 'Rom']))
    expect(pickedIn('Account')).toBe('This computer')
    fireEvent.click(within(segments('Account')).getByRole('radio', { name: 'Rom' }))
    expect(seen).toHaveBeenLastCalledWith({ 'agent-driver': { driver: 'opencode', account: 'Rom' } })
    expect(await screen.findByText('Rom: ChatGPT Plus, GitHub Copilot, and the free models')).toBeTruthy()
  })

  test("with OpenCode, an account is at its limit for the models of that limit's provider alone", async () => {
    const { host } = hostFor(openCode({ name: 'Rom', own: false, limits: { openai: { limitedUntil: inHours(2) }, 'github-copilot': { limitedUntil: inHours(-1) } } }))
    renderWithHost(<Box box="launcher" defaults={on({ driver: 'opencode' })} />, host)
    const rom = () => within(segments('Account')).getByRole('radio', { name: /^Rom/ })
    await waitFor(() => expect(rom().getAttribute('aria-description')).toMatch(/^Limited: resets in 2 h/))
    fireEvent.click(within(segments('Model')).getByRole('radio', { name: 'Opus' }))
    await waitFor(() => expect(rom().getAttribute('aria-description')).toBeNull())
  })

  test('a started OpenCode session has the Account row with one account too: the login it is on', async () => {
    const { host } = hostFor(openCode())
    renderWithHost(<Box box="session" start={{ 'agent-driver': { driver: 'opencode', model: 'openai/gpt-5.6' } }} codingAccount="This computer" />, host)
    await waitFor(() => expect(pickedIn('Account')).toBe('This computer'))
  })

  test("picking another account in the launcher offers that account's models: the models are read again, asked on it (#2523)", async () => {
    const free = [{ id: 'gpt-6-luna', name: 'GPT-6-Luna' }, { id: 'gpt-5.6-luna', name: 'GPT-5.6-Luna' }]
    const pro = [{ id: 'gpt-6.2-sol', name: 'GPT-6.2-Sol' }, ...free]
    const base = hostFor({ list: { claude: [], codex: [{ name: 'Free', own: false }, { name: 'Pro', own: false }], notInstalled: [] } })
    const callComputer = vi.fn((name: string, input: object): Promise<ModuleCallResult> =>
      name === 'agents'
        ? Promise.resolve({ ok: true, output: [OFFERED[0], { ...OFFERED[1], models: { models: (input as { account?: string }).account === 'Pro' ? pro : free } }] })
        : base.callComputer(name, input),
    )
    renderWithHost(<Box box="launcher" defaults={on({ driver: 'codex', model: 'gpt-6-luna' })} />, { ...base.host, callComputer })
    await waitFor(() => expect(within(segments('Model')).getAllByRole('radio').map(radio => radio.textContent)).toEqual(['6-Luna', '5.6-Luna']))
    expect(callComputer).toHaveBeenCalledWith('agents', {})
    fireEvent.click(await screen.findByRole('radio', { name: /Pro/ }))
    await waitFor(() => expect(within(segments('Model')).getAllByRole('radio').map(radio => radio.textContent)).toEqual(['6.2-Sol', '6-Luna', '5.6-Luna']))
    expect(callComputer).toHaveBeenCalledWith('agents', { driver: 'codex', account: 'Pro' })
  })

  test("the launcher's Account row asks again whether one said limited still is as it is picked: its agent says, and the row shows what it found (#3229); while a limit keeps the first out, the line and `Automatic` name the one with room the session takes (#2762)", async () => {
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
    await waitFor(() => expect(within(segments('Account')).getByRole('radio', { name: 'Automatic' }).getAttribute('aria-description')).toBe('The account that resets first: Dani now'))
    expect(say.mock.lastCall?.[0]?.words).toContain('Account: Dani, 39% left')
    expect(within(segments('Account')).getByRole('radio', { name: /Ada/ }).textContent).toBe('Ada, limited')
    // One with room is picked with nothing asked again.
    fireEvent.click(within(segments('Account')).getByRole('radio', { name: /Dani/ }))
    expect(callComputer).not.toHaveBeenCalledWith('recheck', {})
    fireEvent.click(within(segments('Account')).getByRole('radio', { name: /Ada/ }))
    expect(callComputer).toHaveBeenCalledWith('recheck', {})
    await waitFor(() => expect(within(segments('Account')).getByRole('radio', { name: /Ada/ }).textContent).toBe('Ada, 78% left'))
    // Free again, the first one is the one the session takes.
    expect(pickedIn('Account')).toBe('Ada, 78% left')
    expect(say.mock.lastCall?.[0]?.words).toContain('Account: Ada, 78% left')
  })

  test("the launcher's line names the account its session takes, with how full it is, one account too (#2776)", async () => {
    const { host } = hostFor()
    const say = vi.fn()
    renderWithHost(<Box box="launcher" say={say} />, host)
    await waitFor(() => expect(say).toHaveBeenLastCalledWith({ words: "Agent provider: Claude Code · Model: Opus 5.5 (Claude Code's default) · Effort: Low · Account: Ada, 78% left", short: entries('Opus 5.5 Low', 'Ada', 22) }))
    cleanup()
    // One account: no other takes over at its limit, so how full it is matters all the more.
    const alone = hostFor({ list: { ...LISTED, claude: LISTED.claude.slice(0, 1) }, usage: { ...USED, claude: USED.claude.slice(0, 1) } })
    const sayAlone = vi.fn()
    renderWithHost(<Box box="launcher" say={sayAlone} />, alone.host)
    await waitFor(() => expect(pickedIn('Account')).toBe('Ada, 78% left'))
    await waitFor(() => expect(sayAlone).toHaveBeenLastCalledWith({ words: "Agent provider: Claude Code · Model: Opus 5.5 (Claude Code's default) · Effort: Low · Account: Ada, 78% left", short: entries('Opus 5.5 Low', 'Ada', 22) }))
  })

  test("the launcher's line comes in whole: the account with the model from the first word, not added seconds later while how full each account is still being read", async () => {
    const { host: base } = hostFor()
    // How full each account is takes seconds to read, each account's usage asked: here it never answers.
    const callComputer = vi.fn((name: string, input: object): Promise<ModuleCallResult> => (name === 'usage' ? new Promise(() => {}) : base.callComputer(name, input)))
    const say = vi.fn()
    renderWithHost(<Box box="launcher" say={say} />, { ...base, callComputer })
    await waitFor(() => expect(say).toHaveBeenLastCalledWith({ words: "Agent provider: Claude Code · Model: Opus 5.5 (Claude Code's default) · Effort: Low · Account: Ada", short: entries('Opus 5.5 Low', 'Ada') }))
    expect(say.mock.calls.flatMap(([said]) => (said ? [said.short] : []))).toEqual([entries('Opus 5.5 Low', 'Ada')])
    // Its row names the account, and says how full it is once that is read.
    await waitFor(() => expect(within(segments('Account')).getAllByRole('radio').map(radio => radio.textContent)).toEqual(['Automatic', 'Ada', 'Dani']))
  })

  test("the launcher's accounts read hanging does not keep the agent from being picked: its rows are drawn at once, the Account row loading until they come (#3147); the menu button says the agent, model and effort without the account after a moment", async () => {
    const { host: base } = hostFor()
    // The list of accounts does not answer until let go.
    let answer: (result: ModuleCallResult) => void = () => {}
    const slow = new Promise<ModuleCallResult>(resolve => (answer = resolve))
    const callComputer = vi.fn((name: string, input: object): Promise<ModuleCallResult> => (name === 'list' ? slow : base.callComputer(name, input)))
    const say = vi.fn()
    renderWithHost(<Box box="launcher" say={say} />, { ...base, callComputer })
    // Every row is in its place from the first frame, and none is added to them later.
    const rows = () => [...document.querySelectorAll<HTMLElement>('[data-setup-line]')].map(row => row.dataset.setupLine)
    const ROWS = ['Agent provider', 'Model', 'Effort', 'Context', 'Account']
    expect(loadingLines()).toEqual(ROWS)
    await waitFor(() => expect(loadingLines()).toEqual(['Account']))
    expect(rows()).toEqual(ROWS)
    expect(say).not.toHaveBeenCalledWith(expect.objectContaining({ words: expect.any(String) }))
    await waitFor(() => expect(say).toHaveBeenLastCalledWith({ words: "Agent provider: Claude Code · Model: Opus 5.5 (Claude Code's default) · Effort: Low", short: entries('Opus 5.5 Low') }), { timeout: 4_000 })
    expect(screen.queryByRole('radiogroup', { name: 'Account' })).toBeNull()
    // Claude Code and Codex can be picked while the accounts are still out.
    expect(within(segments('Agent provider')).getAllByRole('radio').map(radio => radio.textContent)).toEqual(['Claude Code', 'Codex'])
    answer({ ok: true, output: LISTED })
    await waitFor(() => expect(say).toHaveBeenLastCalledWith({ words: "Agent provider: Claude Code · Model: Opus 5.5 (Claude Code's default) · Effort: Low · Account: Ada, 78% left", short: entries('Opus 5.5 Low', 'Ada', 22) }))
    await waitFor(() => expect(pickedIn('Account')).toBe('Automatic'))
    expect(rows()).toEqual(ROWS)
  })

  test("the launcher's accounts read failing draws the agent, model and effort without the account", async () => {
    const { host: base } = hostFor()
    const callComputer = vi.fn((name: string, input: object): Promise<ModuleCallResult> => (name === 'list' ? Promise.resolve({ ok: false, error: 'the accounts could not be read' }) : base.callComputer(name, input)))
    const say = vi.fn()
    renderWithHost(<Box box="launcher" say={say} />, { ...base, callComputer })
    await waitFor(() => expect(say).toHaveBeenLastCalledWith({ words: "Agent provider: Claude Code · Model: Opus 5.5 (Claude Code's default) · Effort: Low", short: entries('Opus 5.5 Low') }), { timeout: 1_500 })
    expect(screen.getByRole('radiogroup', { name: 'Agent provider' })).toBeTruthy()
    // Nothing loads for good: the row of accounts goes, as do all the rows where the agents cannot be read.
    expect(loadingLines()).toEqual([])
    cleanup()
    forgetRemembered()
    const { container } = renderWithHost(<Box box="launcher" />, { ...base, callComputer: vi.fn(async (name: string, input: object): Promise<ModuleCallResult> => (name === 'agents' ? { ok: false, error: 'the agents could not be read' } : base.callComputer(name, input))) })
    await waitFor(() => expect(container.textContent).toBe(''))
  })

  test('an agent whose program is not here cannot be picked, and says why; an agent with no account read has no row of accounts', async () => {
    const { host } = hostFor({ agents: [OFFERED[0], { ...OFFERED[1], models: { models: [], error: '`codex` not found', missing: true } }], list: { claude: [], codex: [{ name: 'This computer', who: 'Ada L', own: true }], notInstalled: ['codex'] } })
    renderWithHost(<Box box="launcher" />, host)
    await waitFor(() => expect(pickedIn('Agent provider')).toBe('Claude Code'))
    const codex = within(segments('Agent provider')).getByRole('radio', { name: 'Codex' })
    expect(codex.hasAttribute('data-disabled')).toBe(true)
    expect(codex.getAttribute('aria-description')).toBe('Codex is not installed.')
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(screen.queryByRole('radiogroup', { name: 'Account' })).toBeNull()
  })

  test('in a session it says its agent provider, and the model and the effort the record keeps are lit among its picks; the button says them short', async () => {
    const { host } = hostFor()
    const say = vi.fn()
    const { container } = renderWithHost(<Box box="session" say={say} start={{ 'agent-driver': { driver: 'claude-code', model: 'opus', effort: 'high' } }} />, host)
    expect(loadingLines()).toEqual(['Agent provider', 'Model', 'Effort', 'Context'])
    await waitFor(() => expect([pickedIn('Model'), pickedIn('Effort')]).toEqual(['Opus 5.5', 'High']))
    expect(screen.getByText('Claude Code').closest('button')).toBeNull()
    // The agent said with its mark before its name.
    expect(screen.getByText('Claude Code').previousElementSibling?.getAttribute('aria-hidden')).toBe('true')
    expect(say).toHaveBeenLastCalledWith({ words: 'Agent provider: Claude Code · Model: Opus 5.5 · Effort: High', short: entries('Opus 5.5 High') })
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
      { words: 'Agent provider: Claude Code · Model: Opus 5.5 · Effort: High · Account: Dani', short: entries('Opus 5.5 High', 'Dani') },
      { words: 'Agent provider: Claude Code · Model: Opus 5.5 · Effort: High · Account: Dani, 39% left', short: entries('Opus 5.5 High', 'Dani', 61.4) },
    ])
  })

  test("a session on the computer's own login, its agent's one account, says it as the launcher does: by the agent's name for the person, with how full it is, on the button and in the menu (#2776)", async () => {
    const { host } = hostFor({ list: { ...LISTED, claude: LISTED.claude.slice(0, 1) }, usage: { ...USED, claude: USED.claude.slice(0, 1) } })
    const say = vi.fn()
    renderWithHost(<Box box="session" codingAccount="This computer" say={say} start={{ 'agent-driver': { driver: 'claude-code', model: 'opus', effort: 'high' } }} />, host)
    await waitFor(() => expect(say).toHaveBeenLastCalledWith({ words: 'Agent provider: Claude Code · Model: Opus 5.5 · Effort: High · Account: Ada, 78% left', short: entries('Opus 5.5 High', 'Ada', 22) }))
    expect(screen.getByText('Ada').closest('[data-setup-line]')?.textContent).toMatch(/Ada\. 78% of its \w+ limit left/)
  })

  test("in a session its account is a pick among its agent's (#3017): the one its record says lit; another goes with the next message, and says so; one at its limit, or refused, says until when in its tooltip, and can be picked", async () => {
    const hour = 60 * 60_000
    const { host } = hostFor({ list: { ...LISTED, claude: [LISTED.claude[0], { ...LISTED.claude[1], limitedUntil: Date.now() + hour }, { name: 'Rom', own: false, limitedUntil: Date.now() + 5 * hour, refused: 'Your plan has ended' }] } })
    const seen = vi.fn()
    const say = vi.fn()
    const start: SessionOptions = { 'agent-driver': { driver: 'claude-code', model: 'opus', effort: 'high', account: 'This computer' } }
    renderWithHost(<Box box="session" codingAccount="This computer" seen={seen} say={say} start={start} />, host)
    await waitFor(() => expect(pickedIn('Account')).toBe('Ada, 78% left'))
    expect(within(segments('Account')).getAllByRole('radio').map(radio => radio.textContent)).toEqual(['Ada, 78% left', 'Dani, limited', 'Rom, refused'])
    expect(screen.queryByText('From your next message on')).toBeNull()
    // No account is added from a session: that is the launcher's.
    expect(screen.queryByRole('link', { name: 'Add account' })).toBeNull()
    const account = (name: RegExp) => within(segments('Account')).getByRole('radio', { name })
    expect(account(/Dani/).getAttribute('aria-description')).toBe('Limited: resets in 1 h')
    expect(account(/Rom/).getAttribute('aria-description')).toBe('Refused, next try in 5 h: Your plan has ended')
    // In a tooltip on its hover, not in the row.
    expect(screen.queryByText('Limited: resets in 1 h')).toBeNull()
    fireEvent.mouseEnter(account(/Dani/))
    fireEvent.mouseMove(account(/Dani/))
    expect((await screen.findByRole('tooltip')).textContent).toBe('Limited: resets in 1 h')
    fireEvent.click(account(/Dani/))
    expect(seen).toHaveBeenLastCalledWith({ 'agent-driver': { ...start['agent-driver'], account: 'Dani' } })
    await waitFor(() => expect(pickedIn('Account')).toBe('Dani, limited'))
    expect(screen.getAllByText('From your next message on')).toHaveLength(1)
    expect(say.mock.lastCall?.[0]?.words).toContain('Account: Dani, limited')
    // The one it is on, picked again, is no change.
    fireEvent.click(within(segments('Account')).getByRole('radio', { name: /Ada/ }))
    await waitFor(() => expect(screen.queryByText('From your next message on')).toBeNull())
  })

  test("a session whose account is not on this computer's list says it without how full it is", async () => {
    const { host } = hostFor()
    const say = vi.fn()
    renderWithHost(<Box box="session" codingAccount="Suleiman" say={say} start={{ 'agent-driver': { driver: 'claude-code', model: 'opus', effort: 'high' } }} />, host)
    expect(await screen.findByText('Suleiman')).toBeTruthy()
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(say).toHaveBeenLastCalledWith({ words: 'Agent provider: Claude Code · Model: Opus 5.5 · Effort: High · Account: Suleiman', short: entries('Opus 5.5 High', 'Suleiman') })
  })

  test('where this computer has none of the accounts the agent profile ticks, the row names them, and offers none to start on (#3453)', async () => {
    const { host } = hostFor()
    renderWithHost(<Box box="profile" start={{ 'agent-driver': { claude: ['Kit', 'Lou'] } }} />, host)
    expect(await screen.findByText('Not on this computer: Kit, Lou')).toBeTruthy()
    expect(screen.queryByRole('radiogroup', { name: 'Account' })).toBeNull()
  })

  test('in a profile\'s editor its accounts too: "Every account" is ticked while none is picked, ticking one leaves it, ticking it again drops the picks; the Account row holds the ones ticked', async () => {
    const { host } = hostFor()
    const seen = vi.fn()
    renderWithHost(<Box box="profile" start={{ 'agent-driver': { claude: ['Dani'] } }} seen={seen} />, host)
    // A row of the profile's form: its pick says the accounts, and its list ticks them.
    const accounts = await screen.findByRole('button', { name: 'Claude Code accounts' })
    expect(accounts.textContent).toBe('Dani')
    await waitFor(() => expect(within(segments('Account')).getAllByRole('radio').map(radio => radio.textContent)).toEqual(['Dani, 39% left']))
    await openMenu(accounts)
    const checked = (name: string) => screen.getByRole('menuitemcheckbox', { name }).getAttribute('aria-checked')
    await waitFor(() => expect([checked('Every Claude Code account, also new ones'), checked('Claude Code account Dani')]).toEqual(['false', 'true']))
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Every Claude Code account, also new ones' }))
    expect(seen).toHaveBeenLastCalledWith({})
    await waitFor(() => expect(accounts.textContent).toBe('Every account'))
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Claude Code account Ada' }))
    expect(seen).toHaveBeenLastCalledWith({ 'agent-driver': { claude: ['This computer'] } })
  })

  test("a profile's editor has each agent provider's model, effort and account in view, over Default's: one is set without a change of the agent sessions start on (#3232)", async () => {
    const codex = { ...OFFERED[1], models: { models: [{ id: 'sol', name: 'Sol' }, { id: 'astra', name: 'Astra', efforts: [{ id: 'low' }, { id: 'high' }] }] } }
    const { host } = hostFor({ agents: [OFFERED[0], codex], defaults: { ...DEFAULTS, codex: { model: 'sol', efforts: { astra: 'low' } } } })
    const seen = vi.fn()
    renderWithHost(<Box box="profile" defaults={profile({ driver: 'claude-code', context: 'full', claude: ['Dani'], agents: { 'claude-code': { model: 'opus', effort: 'high' } } })} seen={seen} />, host)
    const of = (agent: string, row: string) => within(within(screen.getByRole('region', { name: agent })).getByRole('radiogroup', { name: row }))
    const lit = (agent: string, row: string) => of(agent, row).getAllByRole('radio').find(radio => radio.getAttribute('aria-checked') === 'true')?.textContent
    await waitFor(() => expect([lit('Claude Code', 'Model'), lit('Claude Code', 'Effort'), lit('Claude Code', 'Account'), lit('Codex', 'Model')]).toEqual(['Opus 5.5', 'High', 'Dani, 39% left', 'Sol']))
    expect([pickedIn('Default agent provider'), pickedIn('Context')]).toEqual(['Claude Code', 'Full window'])
    // Adding an account leaves the editor, so it is not offered in it.
    expect(screen.queryByRole('link', { name: 'Add account' })).toBeNull()

    fireEvent.click(of('Codex', 'Model').getByRole('radio', { name: 'Astra' }))
    expect(seen).toHaveBeenLastCalledWith(profile({ agents: { codex: { model: 'astra' } } }))
    await waitFor(() => expect(lit('Codex', 'Effort')).toBe('Low'))
    fireEvent.click(of('Codex', 'Effort').getByRole('radio', { name: 'High' }))
    fireEvent.click(of('Claude Code', 'Effort').getByRole('radio', { name: 'Low' }))
    const agents = { codex: { model: 'astra', effort: 'high' }, 'claude-code': { model: 'opus', effort: 'low' } }
    expect(seen).toHaveBeenLastCalledWith(profile({ agents }))
    expect(pickedIn('Default agent provider')).toBe('Claude Code')
    fireEvent.click(within(segments('Default agent provider')).getByRole('radio', { name: 'Codex' }))
    expect(seen).toHaveBeenLastCalledWith(profile({ driver: 'codex', agents }))
    // Default's accounts are not the profile's: every one of them is a pick of its own.
    await openMenu(screen.getByRole('button', { name: 'Claude Code accounts' }))
    fireEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'Every Claude Code account, also new ones' }))
    expect(seen).toHaveBeenLastCalledWith(profile({ driver: 'codex', agents, claude: [] }))
  })

  test("this computer's own login, signed out, is offered to a profile only while it is picked, and says so", async () => {
    const { host } = hostFor({ list: { claude: [{ name: 'This computer', own: true, signedOut: true }, { name: 'Dani', own: false }], codex: [], notInstalled: [] } })
    renderWithHost(<Box box="profile" />, host)
    await openMenu(await screen.findByRole('button', { name: 'Claude Code accounts' }))
    expect(await screen.findByRole('menuitemcheckbox', { name: 'Claude Code account Dani' })).toBeTruthy()
    expect(screen.queryByRole('menuitemcheckbox', { name: /This computer/ })).toBeNull()
    cleanup()
    renderWithHost(<Box box="profile" start={{ 'agent-driver': { claude: ['This computer'] } }} />, host)
    const accounts = await screen.findByRole('button', { name: 'Claude Code accounts' })
    expect(accounts.textContent).toBe('This computer, signed out')
    await openMenu(accounts)
    expect((await screen.findByRole('menuitemcheckbox', { name: 'Claude Code account This computer, signed out' })).getAttribute('aria-checked')).toBe('true')
    expect(within(document.body).getByRole('menuitemcheckbox', { name: 'Claude Code account Dani' })).toBeTruthy()
  })
})

describe('an agent provider not on this computer', () => {
  const MISSING = { ...OFFERED[1]!, models: { models: [], error: '`codex` not found', missing: true } }
  const STATE = { agent: 'codex', label: 'Codex', list: 'codex', ready: false, problem: '`codex` not found', fix: { kind: 'install', command: 'install codex', problem: '`codex` not found' } }

  test('is installed from where it is picked, in the launcher and in a profile, with the command said; the agents are read again once it is there', async () => {
    for (const box of ['launcher', 'profile'] as const) {
      const { host, callComputer } = hostFor({ agents: [OFFERED[0], MISSING], states: [STATE], install: { ok: true } })
      renderWithHost(<Box box={box} />, host)
      const press = await screen.findByRole('button', { name: 'Install Codex' })
      expect(screen.getByText('install codex')).toBeTruthy()
      const reads = (): number => callComputer.mock.calls.filter(([name]) => name === 'agents').length
      const before = reads()
      callComputer.mockImplementation(async (name: string) => ({ ok: true, output: ({ agents: OFFERED, defaults: DEFAULTS, list: LISTED, usage: USED, states: [{ ...STATE, ready: true }], install: { ok: true } } as Record<string, unknown>)[name] }))
      fireEvent.click(press)
      await waitFor(() => expect(screen.queryByRole('button', { name: 'Install Codex' })).toBeNull())
      expect(callComputer).toHaveBeenCalledWith('install', { agent: 'codex' })
      await waitFor(() => expect(reads()).toBeGreaterThan(before))
      cleanup()
      forgetRemembered()
    }
  })

  test('no row is drawn where every agent is here', async () => {
    const { host, callComputer } = hostFor({ states: [STATE] })
    renderWithHost(<Box box="launcher" />, host)
    await screen.findByRole('radiogroup', { name: 'Agent provider' })
    expect(screen.queryByText('Not installed')).toBeNull()
    expect(callComputer.mock.calls.some(([name]) => name === 'states')).toBe(false)
  })
})

test('a model that may learn from what is sent to it is marked, in view and under More, and a line under the models says what the mark is', async () => {
  const models = ['Able', 'Bold', 'Calm', 'Deft', 'Even'].map(name => ({ id: name.toLowerCase(), name, ...(name === 'Able' || name === 'Even' ? { mayTrain: true } : {}) }))
  const { host } = hostFor({ agents: [{ ...OFFERED[0], models: { models } }], defaults: { 'claude-code': { model: 'bold', efforts: {} } } })
  renderWithHost(<Box box="launcher" />, host)
  const row = await screen.findByRole('radiogroup', { name: 'Model' })
  const marked = within(row).getByRole('radio', { name: 'Able' })
  expect(marked.getAttribute('aria-description')).toBe('Able: may use what you send to improve the model')
  expect(within(row).getByRole('radio', { name: 'Bold' }).querySelector('svg')).toBeNull()
  expect(marked.querySelector('svg')).toBeTruthy()
  expect(row.closest('[data-setup-line]')!.textContent).toMatch(/May use what you send to improve the model$/)
})
