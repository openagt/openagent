import { afterEach, beforeEach, describe, expect, test, vi, onTestFinished } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createRef } from 'react'
import type { Preferences } from '../../../../ui/src/index.js'
import { resetRunHostsForTest } from '../../../../ui/dashboard/lib/run-hosts.js'
import { gear, hoverTooltip, fileStore, imageStore, linePress, openMenu } from '../../../../ui/dashboard/test-utils.js'
import { ModulesContext, mountedOf, type MountedOption, type MountedView } from '../../../../ui/dashboard/lib/use-modules.js'
import { forgetRemembered } from '../../../../ui/dashboard/lib/use-async.js'
import { Unreachable } from '../../../../ui/dashboard/lib/rpc.js'
import type { UiMenuEntry, UiPromptSaveProps } from '@openagt/ui/module'

// Preferences are the shared daemon store; stub them so the composer reads a fixed value.
const updatePreferences = vi.hoisted(() => vi.fn())
let prefs: Preferences = {}
vi.mock('../../../../ui/dashboard/lib/preferences.js', () => ({
  usePreferences: () => prefs,
  usePreferencesLoaded: () => true,
  updatePreferences,
  useActiveProjectId: () => 'p1',
}))
// The editor picker (#727) detects installed editors over an RPC; stub it to none in the test.
vi.mock('../../../../ui/dashboard/lib/editors.js', () => ({ useDetectedEditors: () => [] }))
// Composer loads its own projects for the `@` picker (#743); stub the reads.
const onCommands = vi.hoisted(() => vi.fn())
// The hosts beside this computer the project's modules bring: none unless a test says.
const onRunHosts = vi.hoisted(() => vi.fn(async () => [] as { id: string; label: string }[]))
vi.mock('../../../../ui/dashboard/rpc/projects.js', () => ({ onProjects: () => Promise.resolve([]), onCommands, onRunHosts }))
// An image dropped or pasted is kept by the dashboard: here the call answers what the test says.

// Stub the Tiptap editor (it needs a real DOM/ProseMirror): a plain input driving onChange, a
// "type-submit" button firing onSubmit, and a ref exposing the same handle the composer calls.
//
// The stub models one thing about the real editor deliberately: `loadTemplate` does NOTHING until
// the editor has resolved. Tiptap runs with `immediatelyRender: false`, so on the first render the
// handle is a no-op that returns false — and a stub that answered it synchronously is exactly why a
// carried draft passed here while arriving as an empty composer in a browser. An opening draft
// therefore has to travel as `initialText`, which the editor applies when it is ready.
// It also holds and renders its own text, so a test can ask what is IN the box rather than only
// what Start would send. The two used to be assertable only together, which hid this exact bug: the
// composer's own `prompt` state was set alongside the editor call, so a dropped `loadTemplate` still
// submitted the right text while the user looked at an empty box and had nothing to edit.
vi.mock('./PromptEditor.js', async () => {
  const { forwardRef, useEffect, useImperativeHandle, useRef, useState } = await import('react')
  const PromptEditor = forwardRef((props: any, ref: any) => {
    const [ready, setReady] = useState(false)
    const [held, setHeld] = useState('')
    useEffect(() => setReady(true), []) // resolves a render late, like useEditor
    const put = (text: string) => {
      setHeld(text)
      props.onChange(text)
    }
    useImperativeHandle(ref, () => ({
      clear: () => put(''),
      focus: () => {},
      // Loading a command puts its text in the box, which is what makes it submittable.
      loadTemplate: (text: string) => {
        if (!ready) return false
        put(text)
        return false
      },
      append: (text: string) => put(held.trim() ? `${held}\n\n${text}` : text),
    }))
    const seeded = useRef(false)
    useEffect(() => {
      if (!ready || seeded.current || !props.initialText) return
      seeded.current = true
      put(props.initialText)
    }, [ready, props.initialText])
    return (
      <div>
        <input aria-label="prompt" value={held} onChange={e => put(e.target.value)} disabled={props.disabled} data-seed-focus={String(props.initialFocus ?? true)} data-replaced={props.replacedText} data-label={props.label} data-commands={(props.entries ?? []).map((entry: { label: string }) => entry.label).join(' ')} />
        <button type="button" onClick={() => props.onSubmit()}>
          editor-submit
        </button>
        <button type="button" onClick={() => props.onSubmit(true)}>
          editor-submit-later
        </button>
      </div>
    )
  })
  return { PromptEditor }
})

/** What the `/` menu offers, as the editor was handed them. */
const editorCommands = (): string[] => ((screen.getByLabelText('prompt') as HTMLInputElement).dataset.commands ?? '').split(' ').filter(Boolean)

/** What the editor is actually holding, as opposed to what Start would submit. */
const editorText = (): string => (screen.getByLabelText('prompt') as HTMLInputElement).value

const { Composer } = await import('./Composer.js')
const { BoxNotes } = await import('../../../../ui/dashboard/components/ComposerFrame.js')
type ComposerHandle = import('./Composer.js').ComposerHandle

function renderComposer(over: Partial<Parameters<typeof Composer>[0]> = {}) {
  const onSubmit = vi.fn()
  render(
    <Composer
      files={[]}
      onSubmit={onSubmit}
      busy={false}
      submitLabel="Send"
      submitBusyLabel="Sending…"
      {...over}
    />,
  )
  return { onSubmit }
}

beforeEach(async () => {
  prefs = {}
  updatePreferences.mockReset()
  sessionStorage.clear()
  localStorage.clear()
  resetRunHostsForTest()
  onRunHosts.mockResolvedValue([])
  onCommands.mockReset()
  onCommands.mockResolvedValue({ gitHost: true, remote: true, address: 'github.com/acme/shop' })
})
afterEach(cleanup)

/** The project's modules bring a host beside this computer: the menu's "Runs on" offers it. */
const withHost = () => onRunHosts.mockResolvedValue([{ id: 'actions', label: 'GitHub Actions' }])

/** A module's control in the menu's "Agent": the coding agent's model, say. */
const ROW_CONTROL: MountedView<'composer.control'> = { place: 'composer.control', id: 'model', at: 'agent', package: 'a-module', projects: [], computer: true, View: () => <button type="button">a-model</button> }
const rowControl = () => screen.getByRole('button', { name: 'a-model', hidden: true })

/** A launcher's box, with no module's control in it. */
const LAUNCHER_BOX = { in: 'launcher', options: {}, defaults: {}, onChange: () => {}, busy: false } as const

/** The composer with {@link ROW_CONTROL} mounted, in a launcher's box. */
function renderWithRowControl(over: Partial<Parameters<typeof Composer>[0]> = {}) {
  render(
    <ModulesContext.Provider value={mountedOf({ views: { 'composer.control': [ROW_CONTROL] } })}>
      <Composer files={[]} onSubmit={vi.fn()} busy={false} submitLabel="Send" submitBusyLabel="Sending…" controlBox={LAUNCHER_BOX} {...over} />
    </ModulesContext.Provider>,
  )
}

describe('Composer (#721)', () => {
  test('renders the commands menu and the submit button; with no host beside this computer, no "Runs on"', async () => {
    renderComposer({ submitLabel: 'Start session', controlBox: LAUNCHER_BOX })
    // Commands have a visible surface (#948): the `/` menu stays the fast path, the button is
    // the discoverable one.
    expect(screen.getByRole('button', { name: 'Commands' })).toBeTruthy()
    await waitFor(() => expect(onRunHosts).toHaveBeenCalledWith('p1'))
    await openMenu(gear())
    expect(document.querySelector('[data-setup-line="Runs on"]')).toBeNull()
    // The launcher's send is the session's arrow, named for what it does, shown once the prompt has text.
    expect(screen.queryByRole('button', { name: /Start session/ })).toBeNull()
    fireEvent.change(screen.getByLabelText('prompt'), { target: { value: 'x' } })
    expect((screen.getByRole('button', { name: /Start session/ }) as HTMLButtonElement).disabled).toBe(false)
  })

  test(`a host the project's modules bring is offered in the menu's "Runs on", and picking it or this computer leaves the other unpicked (#2394)`, async () => {
    withHost()
    render(
      <ModulesContext.Provider value={mountedOf()}>
        <Composer files={[]} onSubmit={vi.fn()} busy={false} submitLabel="Send" submitBusyLabel="Sending…" controlBox={LAUNCHER_BOX} />
      </ModulesContext.Provider>,
    )
    await waitFor(() => expect(onRunHosts).toHaveBeenCalledWith('p1'))
    const runOn = await linePress('Runs on')
    await openMenu(runOn)
    fireEvent.click(screen.getByRole('menuitem', { name: /^GitHub Actions/ }))
    await waitFor(() => expect(runOn.textContent).toBe('GitHub Actions'))
    await openMenu(runOn)
    fireEvent.click(screen.getByRole('menuitem', { name: /^This computer/ }))
    await waitFor(() => expect(runOn.textContent).toBe('This computer'))
  })

  test('in a session (#831) the row stays', () => {
    const { onSubmit } = renderComposer({ inAgent: true })
    expect(screen.getByRole('button', { name: 'Commands' })).toBeTruthy()
    fireEvent.change(screen.getByLabelText('prompt'), { target: { value: 'follow-up' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(onSubmit).toHaveBeenCalledWith('follow-up', { later: false, attachments: [] })
  })

  test("a session's box is called a message's, the launcher's a prompt's", () => {
    renderComposer({ inAgent: true })
    expect(screen.getByLabelText('prompt').dataset['label']).toBe('Message')
    cleanup()
    renderComposer()
    expect(screen.getByLabelText('prompt').dataset['label']).toBe('Prompt')
  })

  test('a session\'s send is hidden until the editor has text, then appears and fires onSubmit', () => {
    const { onSubmit } = renderComposer({ inAgent: true })
    // Empty prompt: nothing to send, so the button is not in the DOM (#721).
    expect(screen.queryByRole('button', { name: 'Send' })).toBeNull()
    fireEvent.change(screen.getByLabelText('prompt'), { target: { value: 'ship it' } })
    const submit = screen.getByRole('button', { name: 'Send' })
    expect(submit.hasAttribute('disabled')).toBe(false)
    fireEvent.click(submit)
    expect(onSubmit).toHaveBeenCalledWith('ship it', { later: false, attachments: [] })
  })

  test('a working agent\'s box offers Queue beside the send, with text only: it submits for later, and spins while that goes', async () => {
    let done: () => void = () => {}
    const onSubmit = vi.fn(() => new Promise<void>(resolve => (done = resolve)))
    const view = render(<Composer files={[]} onSubmit={onSubmit} busy={false} submitLabel="Send now" submitBusyLabel="Sending…" queueLabel="Queue" inAgent idleControl={<button type="button">Stop agent</button>} />)
    // Empty: the slot is the idle control's, neither press shows.
    expect(screen.queryByRole('button', { name: 'Queue' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Send now' })).toBeNull()
    fireEvent.change(screen.getByLabelText('prompt'), { target: { value: 'after that, the docs' } })
    fireEvent.click(screen.getByRole('button', { name: 'Queue' }))
    expect(onSubmit).toHaveBeenCalledWith('after that, the docs', { later: true, attachments: [] })
    view.rerender(<Composer files={[]} onSubmit={onSubmit} busy submitLabel="Send now" submitBusyLabel="Sending…" queueLabel="Queue" inAgent idleControl={<button type="button">Stop agent</button>} />)
    // Both are off while it goes; only the one pressed spins.
    const queue = screen.getByRole('button', { name: 'Queue' })
    const send = screen.getByRole('button', { name: 'Send now' })
    expect(queue.hasAttribute('disabled') && send.hasAttribute('disabled')).toBe(true)
    expect(queue.querySelector('.animate-spin')).not.toBeNull()
    expect(send.querySelector('.animate-spin')).toBeNull()
    await act(async () => done())
  })

  test('a working agent\'s Queue and Send now are icons, each named in a tooltip of its own', async () => {
    render(<Composer files={[]} onSubmit={vi.fn()} busy={false} submitLabel="Send now" submitBusyLabel="Sending…" queueLabel="Queue" inAgent idleControl={<button type="button">Stop agent</button>} />)
    fireEvent.change(screen.getByLabelText('prompt'), { target: { value: 'after that, the docs' } })
    const tip = async (name: string): Promise<string | null> => {
      const press = screen.getByRole('button', { name })
      expect(press.textContent).toBe('')
      fireEvent.focus(press)
      const said = (await screen.findByRole('tooltip')).textContent
      fireEvent.blur(press)
      await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull())
      return said
    }
    expect(await tip('Queue')).toMatch(/^Queue: the agent reads it when its turn ends/)
    expect(await tip('Send now')).toMatch(/^Send now: the agent reads it at its next step/)
  })

  describe('⌘ or Ctrl held in the text', () => {
    const working = () => {
      render(<Composer files={[]} onSubmit={vi.fn()} busy={false} submitLabel="Send now" submitBusyLabel="Sending…" queueLabel="Queue" inAgent idleControl={<button type="button">Stop agent</button>} />)
      fireEvent.change(screen.getByLabelText('prompt'), { target: { value: 'after that, the docs' } })
    }
    /** Which press is drawn as the solid one, Enter's. */
    const solid = () => (['Queue', 'Send now'] as const).filter(name => screen.getByRole('button', { name }).dataset.variant === 'default')

    test.each(['Meta', 'Control'])('draws Queue as the solid press while %s is down, the send as the quiet one, and back once it is let go', key => {
      working()
      expect(solid()).toEqual(['Send now'])
      fireEvent.keyDown(screen.getByLabelText('prompt'), { key })
      expect(solid()).toEqual(['Queue'])
      expect(screen.getByRole('button', { name: 'Send now' }).dataset.variant).toBe('ghost')
      fireEvent.keyUp(screen.getByLabelText('prompt'), { key })
      expect(solid()).toEqual(['Send now'])
    })

    test('another key pressed with it was another shortcut: no swap until the key is pressed afresh', () => {
      working()
      const box = screen.getByLabelText('prompt')
      fireEvent.keyDown(box, { key: 'Meta', metaKey: true })
      fireEvent.keyDown(box, { key: 'c', metaKey: true })
      expect(solid()).toEqual(['Send now'])
      fireEvent.keyDown(box, { key: 'Meta', metaKey: true, repeat: true })
      expect(solid()).toEqual(['Send now'])
      fireEvent.keyUp(box, { key: 'Meta' })
      fireEvent.keyDown(box, { key: 'Meta', metaKey: true })
      expect(solid()).toEqual(['Queue'])
      // Enter is what the swap is shown for: it stays.
      fireEvent.keyDown(box, { key: 'Enter', metaKey: true })
      expect(solid()).toEqual(['Queue'])
    })

    test('held with Shift, it is another shortcut: no swap', () => {
      working()
      fireEvent.keyDown(screen.getByLabelText('prompt'), { key: 'Meta', metaKey: true, shiftKey: true })
      expect(solid()).toEqual(['Send now'])
    })

    test('the text losing the keyboard, or the window, ends it', () => {
      working()
      const box = screen.getByLabelText('prompt')
      fireEvent.keyDown(box, { key: 'Meta' })
      fireEvent.blur(box)
      expect(solid()).toEqual(['Send now'])
      fireEvent.keyDown(box, { key: 'Meta' })
      expect(solid()).toEqual(['Queue'])
      act(() => void window.dispatchEvent(new Event('blur')))
      expect(solid()).toEqual(['Send now'])
    })

    test('held on a press rather than in the text, nothing changes', () => {
      working()
      fireEvent.keyDown(screen.getByRole('button', { name: 'Queue' }), { key: 'Meta' })
      expect(solid()).toEqual(['Send now'])
    })

    test('without Queue (the launcher, an ended session) the send stays the solid one', () => {
      renderComposer({ inAgent: true })
      fireEvent.change(screen.getByLabelText('prompt'), { target: { value: 'go on' } })
      fireEvent.keyDown(screen.getByLabelText('prompt'), { key: 'Meta' })
      expect(screen.getByRole('button', { name: 'Send' }).dataset.variant).toBe('default')
    })
  })

  test('without a queue label (the launcher, an ended session) there is only the send', () => {
    renderComposer({ inAgent: true })
    fireEvent.change(screen.getByLabelText('prompt'), { target: { value: 'go on' } })
    expect(screen.getByRole('button', { name: 'Send' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Queue' })).toBeNull()
  })

  test('the editor\'s Enter submits, and its Cmd/Ctrl+Enter submits for later', async () => {
    const { onSubmit } = renderComposer()
    fireEvent.change(screen.getByLabelText('prompt'), { target: { value: 'go' } })
    fireEvent.click(screen.getByText('editor-submit'))
    expect(onSubmit).toHaveBeenCalledWith('go', { later: false, attachments: [] })
    // The latch against a double press holds until the first submit settled.
    await new Promise(resolve => setTimeout(resolve, 0))
    fireEvent.click(screen.getByText('editor-submit-later'))
    expect(onSubmit).toHaveBeenLastCalledWith('go', { later: true, attachments: [] })
  })

  test('while OpenAgent is not answering, nothing is sent, by the button or by the keyboard, and the text stays', async () => {
    const { DaemonDown } = await import('../../../../ui/dashboard/lib/use-daemon-health.js')
    const onSubmit = vi.fn()
    render(
      <DaemonDown.Provider value>
        <Composer files={[]} onSubmit={onSubmit} busy={false} submitLabel="Send" submitBusyLabel="Sending…" />
      </DaemonDown.Provider>,
    )
    fireEvent.change(screen.getByLabelText('prompt'), { target: { value: 'ship it' } })
    expect(screen.getByRole('button', { name: 'Send' }).hasAttribute('disabled')).toBe(true)
    fireEvent.click(screen.getByText('editor-submit'))
    expect(onSubmit).not.toHaveBeenCalled()
    expect(editorText()).toBe('ship it')
  })

  test("a session's message goes while OpenAgent is not answering: it reaches it once it is back", async () => {
    const { DaemonDown } = await import('../../../../ui/dashboard/lib/use-daemon-health.js')
    const onSubmit = vi.fn()
    render(
      <DaemonDown.Provider value>
        <Composer files={[]} onSubmit={onSubmit} busy={false} submitLabel="Send" submitBusyLabel="Sending…" inAgent />
      </DaemonDown.Provider>,
    )
    fireEvent.change(screen.getByLabelText('prompt'), { target: { value: 'ship it' } })
    expect(screen.getByRole('button', { name: 'Send' }).hasAttribute('disabled')).toBe(false)
    fireEvent.click(screen.getByText('editor-submit'))
    expect(onSubmit).toHaveBeenCalledWith('ship it', { later: false, attachments: [] })
  })

  test('mirrors prompt changes out via onPromptChange', () => {
    const onPromptChange = vi.fn()
    renderComposer({ onPromptChange })
    fireEvent.change(screen.getByLabelText('prompt'), { target: { value: 'hi' } })
    expect(onPromptChange).toHaveBeenLastCalledWith('hi')
  })

  /** A module offering the project's commands (`composer.menu`): one ready, one waiting to reach the branch runs start from. */
  function commandsModule() {
    const list = vi.fn(async () => [{ id: 'work-queue', label: '/work-queue', text: '/work-queue ', description: 'Work the agent queue' }, { id: 'ship', label: '/ship', text: '/ship ', waiting: 'main' }])
    const entry = { place: 'composer.menu' as const, id: 'commands', list, package: '@acme/skills', module: 'skills', projects: ['p1'] }
    return { list, modules: mountedOf({ options: { 'composer.menu': [entry] } }) }
  }

  test("a command a module offers, picked from the menu, loads as its slash line, and what is sent is that line plus the argument typed after it; one still waiting is said so, and the `/` menu leaves it out", async () => {
    forgetRemembered()
    const onLoaded = vi.fn()
    const onSubmit = vi.fn()
    const { list, modules } = commandsModule()
    render(
      <ModulesContext.Provider value={modules}>
        <Composer files={[]} onSubmit={onSubmit} onLoaded={onLoaded} busy={false} submitLabel="Send" submitBusyLabel="Sending…" />
      </ModulesContext.Provider>,
    )
    await waitFor(() => expect(list).toHaveBeenCalledWith(expect.objectContaining({ package: '@acme/skills' }), 'p1'))
    await waitFor(() => expect(editorCommands()).toEqual(['/work-queue']))
    fireEvent.click(screen.getByRole('button', { name: 'Commands' }))
    expect(await screen.findByText('waiting to reach main')).toBeTruthy()
    fireEvent.click(await screen.findByText('/work-queue'))
    expect(editorText()).toBe('/work-queue ')
    expect(onLoaded).toHaveBeenCalledWith('/work-queue', false)
    fireEvent.change(screen.getByLabelText('prompt'), { target: { value: '/work-queue now' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(onSubmit).toHaveBeenCalledWith('/work-queue now', { later: false, attachments: [] })
  })

  /** A module offering saved prompts, as `offered` holds them: deleting one takes it out; its panel saves at a press. */
  function promptsModule(offered: UiMenuEntry[], of: Partial<MountedOption<'composer.menu'>> = {}) {
    const list = vi.fn(async () => offered)
    const remove = vi.fn(async (_host: unknown, _projectId: string, id: string) => {
      offered = offered.filter(prompt => prompt.id !== id)
      return { ok: true as const }
    })
    const panels: UiPromptSaveProps[] = []
    const SavePanel = (props: UiPromptSaveProps) => {
      panels.push(props)
      return (
        <button type="button" onClick={() => props.onDone(true)}>
          module-save
        </button>
      )
    }
    const entry: MountedOption<'composer.menu'> = { place: 'composer.menu', id: 'saved-prompts', list, remove, Save: SavePanel, package: '@openagt/saved-prompts', projects: ['p1'], ...of }
    return { entry, list, remove, panels }
  }

  test("the saved prompts the project's module offers are in the Commands menu under whose they are: one loads, one is deleted through the module, and Save prompt opens the module's panel with what the box holds (#2394)", async () => {
    forgetRemembered()
    const { entry, list, remove, panels } = promptsModule([
      { id: 'person:a', label: 'Deep review', text: 'Audit this PR.', group: 'Your saved prompts' },
      { id: 'project:b', label: 'Release notes', text: 'Write the notes.', group: 'Project saved prompts' },
    ])
    const onLoaded = vi.fn()
    render(
      <ModulesContext.Provider value={mountedOf({ options: { 'composer.menu': [entry] } })}>
        <Composer files={[]} onSubmit={vi.fn()} onLoaded={onLoaded} busy={false} submitLabel="Send" submitBusyLabel="Sending…" />
      </ModulesContext.Provider>,
    )
    await waitFor(() => expect(list).toHaveBeenCalledWith(expect.objectContaining({ package: '@openagt/saved-prompts' }), 'p1'))
    await openMenu(screen.getByRole('button', { name: 'Commands' }))
    expect(await screen.findByText('Project saved prompts')).toBeTruthy()
    fireEvent.click(screen.getByText('Deep review'))
    expect(editorText()).toBe('Audit this PR.')
    expect(onLoaded).toHaveBeenCalledWith('Deep review', false)

    await openMenu(screen.getByRole('button', { name: 'Commands' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Delete saved prompt Release notes' }))
    await waitFor(() => expect(remove).toHaveBeenCalledWith(expect.objectContaining({ package: '@openagt/saved-prompts' }), 'p1', 'project:b'))
    await waitFor(() => expect(screen.queryByText('Release notes')).toBeNull())

    await openMenu(screen.getByRole('button', { name: 'Commands' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: /Save prompt/ }))
    expect(panels.at(-1)).toMatchObject({ projectId: 'p1', text: 'Audit this PR.' })
    const reads = list.mock.calls.length
    fireEvent.click(screen.getByRole('button', { name: 'module-save' }))
    await waitFor(() => expect(list.mock.calls.length).toBeGreaterThan(reads))
    expect(screen.queryByRole('button', { name: 'module-save' })).toBeNull()
  })

  test('with no module offering saved prompts, the Commands menu has none and no way to save one (#2394)', async () => {
    forgetRemembered()
    render(
      <ModulesContext.Provider value={commandsModule().modules}>
        <Composer files={[]} onSubmit={vi.fn()} busy={false} submitLabel="Send" submitBusyLabel="Sending…" />
      </ModulesContext.Provider>,
    )
    await openMenu(screen.getByRole('button', { name: 'Commands' }))
    expect(await screen.findByText('/work-queue')).toBeTruthy()
    expect(screen.queryByRole('menuitem', { name: /Save prompt/ })).toBeNull()
  })

  test('with no module offering commands, the Commands menu says the project has none', async () => {
    forgetRemembered()
    renderComposer()
    await openMenu(screen.getByRole('button', { name: 'Commands' }))
    expect(await screen.findByText('This project has no commands.')).toBeTruthy()
  })

  // #1139: a draft carried across a navigation lands in sessionStorage; the launcher seeds it into
  // the editor on mount, and takes it once.
  test('the launcher rehydrates a carried draft (#1139)', () => {
    sessionStorage.setItem('oa.pending-draft', 'carried from a ticket')
    const { onSubmit } = renderComposer({ submitLabel: 'Start session' })
    fireEvent.click(screen.getByRole('button', { name: /Start session/ }))
    expect(onSubmit).toHaveBeenCalledWith('carried from a ticket', { later: false, attachments: [] })
    expect(sessionStorage.getItem('oa.pending-draft')).toBeNull() // taken once
  })

  test('a carried draft is IN the editor, not just in what Start would send (#1139)', () => {
    // The regression the stub models: the draft is taken and cleared on the first render, while the
    // editor is not there yet to receive it. Seeding it as `initialText` is what keeps those two
    // facts from cancelling out. Asserted on the box rather than on submit, because submit was
    // right the whole time this was broken — the user was the one looking at an empty composer.
    const draft = 'Work on tickets/a.md. Do not start any other ticket.'
    sessionStorage.setItem('oa.pending-draft', draft)
    renderComposer({ submitLabel: 'Start session' })
    expect(editorText()).toBe(draft)
  })

  test('what is typed is back when the box is drawn again, after a navigation or a reload, for that box alone, until it is sent', () => {
    renderComposer({ draftKey: 'launcher:p1' })
    fireEvent.change(screen.getByLabelText('prompt'), { target: { value: 'a long draft I care about' } })
    cleanup()
    renderComposer({ draftKey: 'p1:run-2' })
    expect(editorText()).toBe('')
    cleanup()
    renderComposer({ draftKey: 'launcher:p1' })
    expect(editorText()).toBe('a long draft I care about')
    // Sent: the caller empties the box, and nothing is kept.
    fireEvent.change(screen.getByLabelText('prompt'), { target: { value: '' } })
    cleanup()
    renderComposer({ draftKey: 'launcher:p1' })
    expect(editorText()).toBe('')
  })

  test('a draft handed over to a box that kept one is loaded over it, said as a load over a draft, and the kept one is under it for an undo', () => {
    const onLoaded = vi.fn()
    localStorage.setItem('oa.draft:launcher:p1', 'my own long draft')
    sessionStorage.setItem('oa.pending-draft', 'carried from a ticket')
    renderComposer({ draftKey: 'launcher:p1', onLoaded })
    expect(editorText()).toBe('carried from a ticket')
    expect(screen.getByLabelText('prompt').getAttribute('data-replaced')).toBe('my own long draft')
    expect(onLoaded).toHaveBeenCalledWith('The prompt', true)
    cleanup()
    onLoaded.mockReset()
    // The same words handed over again replace nothing.
    sessionStorage.setItem('oa.pending-draft', 'carried from a ticket')
    renderComposer({ draftKey: 'launcher:p1', onLoaded })
    expect(screen.getByLabelText('prompt').getAttribute('data-replaced')).toBeNull()
    expect(onLoaded).not.toHaveBeenCalled()
  })

  test('on a phone a kept draft comes back without the caret, and one a press handed over takes it; elsewhere a kept draft takes it', () => {
    const seedFocus = () => screen.getByLabelText('prompt').getAttribute('data-seed-focus')
    localStorage.setItem('oa.draft:launcher:p1', 'a long draft I care about')
    renderComposer({ draftKey: 'launcher:p1' })
    expect(seedFocus()).toBe('true')
    cleanup()
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: true, media: query, addEventListener: () => {}, removeEventListener: () => {} }))
    try {
      renderComposer({ draftKey: 'launcher:p1' })
      expect(editorText()).toBe('a long draft I care about')
      expect(seedFocus()).toBe('false')
      cleanup()
      sessionStorage.setItem('oa.pending-draft', 'carried from a ticket')
      renderComposer({ draftKey: 'launcher:p1' })
      expect(editorText()).toBe('carried from a ticket')
      expect(seedFocus()).toBe('true')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  test('words handed back go after what is typed in the box, and are kept with it', () => {
    const box = createRef<ComposerHandle>()
    const onSubmit = vi.fn()
    render(<Composer ref={box} files={[]} onSubmit={onSubmit} busy={false} submitLabel="Send" submitBusyLabel="Sending…" inAgent draftKey="p1:run-2" />)
    fireEvent.change(screen.getByLabelText('prompt'), { target: { value: 'a new thought' } })
    act(() => box.current!.append('the words it never read'))
    expect(localStorage.getItem('oa.draft:p1:run-2')).toBe('a new thought\n\nthe words it never read')
    fireEvent.click(screen.getByText('editor-submit'))
    expect(onSubmit).toHaveBeenCalledWith('a new thought\n\nthe words it never read', { later: false, attachments: [] })
  })

  test('a browser that keeps nothing still has the draft in the box, and it is sent', () => {
    const refuse = () => {
      throw new DOMException('The storage is off', 'SecurityError')
    }
    const refused = (['getItem', 'setItem', 'removeItem'] as const).map(method => vi.spyOn(Storage.prototype, method).mockImplementation(refuse))
    try {
      const onPromptChange = vi.fn()
      const { onSubmit } = renderComposer({ inAgent: true, draftKey: 'p1:run-2', onPromptChange })
      fireEvent.change(screen.getByLabelText('prompt'), { target: { value: 'a draft with nowhere to go' } })
      expect(editorText()).toBe('a draft with nowhere to go')
      expect(onPromptChange).toHaveBeenLastCalledWith('a draft with nowhere to go')
      fireEvent.click(screen.getByText('editor-submit'))
      expect(onSubmit).toHaveBeenCalledWith('a draft with nowhere to go', { later: false, attachments: [] })
    } finally {
      for (const spy of refused) spy.mockRestore()
    }
  })

  test('an in-session composer does not rehydrate a carried draft (#1066)', () => {
    sessionStorage.setItem('oa.pending-draft', 'not for here')
    renderComposer({ inAgent: true })
    expect(sessionStorage.getItem('oa.pending-draft')).toBe('not for here') // launcher-only
    expect(screen.queryByRole('button', { name: 'Send' })).toBeNull() // nothing seeded
  })

  test('no row stands above the box, on the launcher or inside a session: "Runs on" is in the launcher\'s menu, and a session says where it runs, when not here, after the button under the box', async () => {
    withHost()
    renderComposer({ controlBox: LAUNCHER_BOX })
    await linePress('Runs on')
    expect(box().previousElementSibling).toBeNull()
    cleanup()
    renderComposer({ inAgent: true, ranOn: <span>a host</span> })
    expect(box().previousElementSibling).toBeNull()
    expect(box().nextElementSibling!.firstElementChild!.contains(screen.getByText('a host'))).toBe(true)
  })

  test("inside a session, what it is given for the row's right end stands before how full its context is, and what it is given for the box lies in the box", () => {
    renderComposer({ inAgent: true, rowEnd: <span>its pull requests</span>, sessionContext: <span>its context</span>, onBox: <span>the step's card</span> })
    const row = box().nextElementSibling!
    expect(screen.getByText('its pull requests').compareDocumentPosition(screen.getByText('its context')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(row.contains(screen.getByText('its pull requests'))).toBe(true)
    expect(box().contains(screen.getByText("the step's card"))).toBe(true)
    expect(box().className.split(' ')).toContain('relative')
  })

  test('the caller\'s notes lie over the page above the box, none in the box\'s flow; a page that keeps a place for them gets them there', () => {
    renderComposer({ notes: <p role="alert">Could not send.</p> })
    const notes = screen.getByRole('alert').parentElement!
    expect(notes.parentElement!.className).toContain('absolute')
    expect(notes.parentElement!.className).toContain('bottom-full')
    cleanup()
    // Where the page's own words are right above the box, they go under its row, in the page's flow: laid over what follows, they would hide it.
    render(<Composer files={[]} onSubmit={vi.fn()} busy={false} submitLabel="Send" submitBusyLabel="Sending…" notesUnder notes={<p role="alert">Could not send.</p>} />)
    const under = screen.getByRole('alert').parentElement!
    expect(under.className).not.toContain('absolute')
    expect(under.parentElement!.className).not.toContain('absolute')
    expect(screen.getByLabelText('prompt').closest('.border')!.contains(under)).toBe(false)
    expect(screen.getByLabelText('prompt').closest('.border')!.contains(notes)).toBe(false)
    cleanup()
    const place = document.createElement('div')
    document.body.append(place)
    render(
      <BoxNotes.Provider value={place}>
        <Composer files={[]} onSubmit={vi.fn()} busy={false} submitLabel="Send" submitBusyLabel="Sending…" notes={<p role="alert">Could not send.</p>} />
      </BoxNotes.Provider>,
    )
    expect(place.contains(screen.getByRole('alert'))).toBe(true)
    place.remove()
  })

  test('a box whose send is on its way sends nothing more, by the arrow or the keyboard, and keeps what is typed', () => {
    const { onSubmit } = renderComposer({ busy: true })
    fireEvent.change(screen.getByLabelText('prompt'), { target: { value: 'ship it' } })
    // The send waits, its spinner in full, refusing presses.
    expect((screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    fireEvent.click(screen.getByText('editor-submit'))
    expect(onSubmit).not.toHaveBeenCalled()
    expect(editorText()).toBe('ship it')
  })

})

// The bordered box: the nearest element around the editor that draws the border.
const box = (): HTMLElement => {
  let el: HTMLElement = screen.getByLabelText('prompt')
  while (!el.className.split(' ').includes('border')) el = el.parentElement!
  return el
}
const commands = () => screen.getByRole('button', { name: 'Commands' })

describe('the box', () => {
  test("the files that go with the message are chips in the box, above its text, each by its name with its path in its hover, and its × takes it off; + offers a file of the project where the box points at files", async () => {
    const onDetach = vi.fn()
    renderComposer({ files: ['src/app.ts', 'README.md'], addContext: () => {}, attached: ['src/app.ts'], onDetach })
    const chips = within(screen.getByRole('list', { name: 'Files' })).getAllByRole('listitem')
    expect(chips.map(chip => [chip.textContent, chip.title])).toEqual([['app.ts', 'src/app.ts']])
    expect(box().contains(chips[0]!)).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Take src/app.ts off' }))
    expect(onDetach).toHaveBeenCalledWith('src/app.ts')
    await openMenu(commands())
    expect(await screen.findByRole('menuitem', { name: /^File from / })).toBeTruthy()
  })

  test('with the keyboard in it, or in the menu its + opened, its edge and its shadow are the lit ones: no ring, and no colour', () => {
    renderComposer()
    const cls = box().className.split(' ')
    expect(cls).toEqual(expect.arrayContaining(['border-(--box-edge)', 'shadow-(--box-shadow)', 'focus-within:border-(--box-edge-lit)', 'focus-within:shadow-(--box-shadow-lit)', 'has-[[aria-expanded=true]]:border-(--box-edge-lit)', 'has-[[aria-expanded=true]]:shadow-(--box-shadow-lit)']))
    expect(cls.filter(c => c.includes('outline') || c.includes('ring') || c.includes('border-primary'))).toEqual([])
  })

  test('lit, it is raised over a tray that holds it and the row under it, a grey sunk by an inner shadow, with the keyboard in the box or in the menu its + opened (#2881)', () => {
    renderWithRowControl()
    const tray = box().parentElement!
    const lit = (when: string) => [`has-[[data-slot=message-box]${when}]:before:bg-(--box-tray)`, `has-[[data-slot=message-box]${when}]:before:shadow-(--box-tray-shadow)`]
    expect(tray.className.split(' ')).toEqual(expect.arrayContaining([...lit(':focus-within'), ...lit('_[aria-expanded=true]')]))
    expect(tray.contains(gear())).toBe(true)
  })

  test('the button under it stands on the tray with no edge and no fill of its own, with the keyboard in the box or in the menu its + opened (#2714, #2881)', () => {
    renderWithRowControl()
    const lit = (when: string) => [`group-has-[[data-slot=message-box]${when}]/composer:border-transparent`, `group-has-[[data-slot=message-box]${when}]/composer:bg-transparent`]
    expect(gear().className.split(' ')).toEqual(expect.arrayContaining([...lit(':focus-within'), ...lit('_[aria-expanded=true]')]))
    // What those classes look for: the box, in the group the button is in too.
    const card = gear().closest('.group\\/composer')!
    expect(card.querySelector('[data-slot=message-box]')).toBe(box())
  })

  test('it holds the commands menu, the text and the submit: the button of its menu is outside it, on the row under it', async () => {
    renderWithRowControl()
    fireEvent.change(screen.getByLabelText('prompt'), { target: { value: 'x' } })
    expect(box().contains(screen.getByRole('button', { name: 'Send' }))).toBe(true)
    expect(box().contains(commands())).toBe(true)
    expect(box().contains(gear())).toBe(false)
    expect(box().nextElementSibling!.contains(gear())).toBe(true)
    cleanup()
    renderComposer({ inAgent: true })
    fireEvent.change(screen.getByLabelText('prompt'), { target: { value: 'x' } })
    expect(box().contains(screen.getByRole('button', { name: 'Send' }))).toBe(true)
  })

  test('the commands menu is at the left of the text and a session\'s send at its right, both kept at its last line', () => {
    renderComposer({ inAgent: true })
    const editor = screen.getByLabelText('prompt')
    const submit = box().querySelector('button[aria-label="Send"]')!
    // With no image, the box is the one row: the +, the text and the send, kept at its last line.
    const row = box().firstElementChild as HTMLElement
    expect(row.firstElementChild!.contains(commands())).toBe(true)
    expect(commands().compareDocumentPosition(editor) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(editor.compareDocumentPosition(submit) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(row.className).toContain('items-end')
  })

  test('a session\'s idle control takes the submit\'s place in the box', () => {
    renderComposer({ inAgent: true, idleControl: <button type="button">stop</button> })
    expect(box().contains(screen.getByRole('button', { name: 'stop' }))).toBe(true)
  })
})

describe('the rows around the box', () => {
  test("under the box one button, on the box's left edge, its menu holding the modules' controls and the caller's lines: none of them in the row", async () => {
    renderWithRowControl({ setup: { said: 'Agent profile Default · 3 skills', lines: <span>a-line</span> } })
    const under = box().nextElementSibling!
    expect(under.contains(gear())).toBe(true)
    expect(under.querySelector('button')).toBe(gear())
    // One line of it is 32 high: the button's 24, with 4 over it and 4 under.
    expect(under.firstElementChild!.className.split(' ')).toContain('py-1')
    expect(gear().parentElement!.className.split(' ')).toContain('h-6')
    expect(under.contains(screen.getByText('a-line'))).toBe(false)
    expect(under.contains(rowControl())).toBe(false)
    expect((await hoverTooltip(gear())).textContent).toBe('Agent profile Default · 3 skills')
    await openMenu(gear())
    expect(screen.getByRole('region', { name: 'This session' }).textContent).toContain('a-line')
  })

  test('with no box for the modules\' controls, no button', () => {
    renderComposer()
    expect(screen.queryByRole('button', { name: /^Session setup/ })).toBeNull()
  })

  test("a session's words of its own close the row under the box", () => {
    renderComposer({ inAgent: true, sessionContext: <span>a-context</span> })
    expect(box().nextElementSibling!.lastElementChild!.textContent).toBe('a-context')
  })
})

describe('in a session', () => {
  test('there is no "Runs on" pick: a session already runs where it was started', async () => {
    withHost()
    renderComposer({ inAgent: true, controlBox: { ...LAUNCHER_BOX, in: 'session', agentId: 'a1' } })
    await openMenu(gear())
    expect(document.querySelector('[data-setup-line="Runs on"]')).toBeNull()
    expect(screen.getByRole('button', { name: 'Commands' })).toBeTruthy()
  })

  test('there is no row above the box: the box is the first thing the composer draws', () => {
    renderComposer({ inAgent: true })
    expect(box().previousElementSibling).toBeNull()
  })
})

describe('images', () => {
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const image = (name = 'shot.png', type = 'image/png') => new File([PNG], name, { type })
  const kept = (n: number) => `${String(n).repeat(64)}.png`
  /** A paste of `files`, and of words too when `text` is given, as a browser hands them to the box. */
  const paste = (files: File[], text?: string) =>
    fireEvent.paste(screen.getByLabelText('prompt'), { clipboardData: { files, types: [...(text !== undefined ? ['text/plain'] : []), 'Files'], getData: () => text ?? '' } })
  const drop = (files: File[]) => fireEvent.drop(box(), { dataTransfer: { files, types: ['Files'] } })
  const tiles = () => screen.queryAllByRole('button', { name: /^Open image / })
  // The module that keeps the images: its keep stands in for its server part.
  const sendImage = vi.fn()
  const store = imageStore(async (_host, { data }) => sendImage(data.type, new Uint8Array(await data.arrayBuffer())))
  const renderComposer = (over: Partial<Parameters<typeof Composer>[0]> = {}) => {
    const onSubmit = vi.fn()
    render(
      <ModulesContext.Provider value={mountedOf({ options: { 'composer.attachments': [store] } })}>
        <Composer files={[]} onSubmit={onSubmit} busy={false} submitLabel="Send" submitBusyLabel="Sending…" {...over} />
      </ModulesContext.Provider>,
    )
    return { onSubmit }
  }

  beforeEach(() => {
    sendImage.mockReset()
    let made = 0
    URL.createObjectURL = vi.fn(() => `blob:image-${(made += 1)}`)
    URL.revokeObjectURL = vi.fn()
  })

  test('a pasted screenshot is a tile in a row above the text, inside the box, kept at once; the send goes with its name', async () => {
    sendImage.mockResolvedValue({ ok: true, name: kept(1) })
    const { onSubmit } = renderComposer({ inAgent: true })
    paste([image()])
    expect(tiles()).toHaveLength(1)
    const row = screen.getByRole('list', { name: 'Images' })
    expect(box().contains(row)).toBe(true)
    expect(row.compareDocumentPosition(screen.getByLabelText('prompt')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(row.className).toContain('gap-2')
    expect(row.querySelector('li')!.className).toContain('size-[120px]')
    expect(row.querySelector('li')!.className).toContain('rounded-[10px]')
    expect(row.querySelector('img')!.className).toContain('object-contain')
    await waitFor(() => expect(sendImage).toHaveBeenCalledWith('image/png', PNG))
    fireEvent.change(screen.getByLabelText('prompt'), { target: { value: 'What word is in it?' } })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send' }).hasAttribute('disabled')).toBe(false))
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(onSubmit).toHaveBeenCalledWith('What word is in it?', { later: false, attachments: [kept(1)] })
  })

  test('an image goes alone: the send is there with no words, in the place of a working agent\'s Stop, and gone once the image is taken out', async () => {
    sendImage.mockResolvedValue({ ok: true, name: kept(1) })
    const { onSubmit } = renderComposer({ inAgent: true, queueLabel: 'Queue', idleControl: <button type="button">Stop</button> })
    expect(screen.queryByRole('button', { name: 'Send' })).toBeNull()
    paste([image()])
    expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send' }).hasAttribute('disabled')).toBe(false))
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(onSubmit).toHaveBeenCalledWith('', { later: false, attachments: [kept(1)] })
    // The first send settles before the next press counts.
    await act(async () => {})
    fireEvent.click(screen.getByRole('button', { name: 'Queue' }))
    expect(onSubmit).toHaveBeenLastCalledWith('', { later: true, attachments: [kept(1)] })
    fireEvent.click(screen.getByRole('button', { name: 'Remove image 1' }))
    expect(screen.getByRole('button', { name: 'Stop' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Send' })).toBeNull()
  })

  test('the send waits while an image is still being kept, and while one could not be, until its X takes it out', async () => {
    let answer: (value: unknown) => void = () => {}
    sendImage.mockReturnValueOnce(new Promise(resolve => (answer = resolve))).mockResolvedValueOnce({ ok: false, error: 'The image is larger than the agent takes' })
    const { onSubmit } = renderComposer({ inAgent: true })
    fireEvent.change(screen.getByLabelText('prompt'), { target: { value: 'Look' } })
    paste([image()])
    await waitFor(() => expect(sendImage).toHaveBeenCalledTimes(1))
    expect(screen.getByRole('status', { name: 'Keeping the image' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Send' }).hasAttribute('disabled')).toBe(true)
    await act(async () => answer({ ok: true, name: kept(2) }))
    expect(screen.getByRole('button', { name: 'Send' }).hasAttribute('disabled')).toBe(false)
    drop([image('big.png')])
    expect(await screen.findByRole('img', { name: 'Image 2: The image is larger than the agent takes' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Send' }).hasAttribute('disabled')).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Remove image 2' }))
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(onSubmit).toHaveBeenCalledWith('Look', { later: false, attachments: [kept(2)] })
  })

  test('a keep OpenAgent refused says why on its tile; one that never reached it says OpenAgent cannot be reached', async () => {
    sendImage.mockRejectedValueOnce(new Error('the call input is too large')).mockRejectedValueOnce(new Unreachable())
    renderComposer({ inAgent: true })
    drop([image('big.png')])
    expect(await screen.findByRole('img', { name: 'Image 1: The image could not be kept: the call input is too large' })).toBeTruthy()
    drop([image('later.png')])
    expect(await screen.findByRole('img', { name: 'Image 2: The image could not be kept. Can’t reach OpenAgent: it may be restarting. Try again in a moment.' })).toBeTruthy()
  })

  test('the X on a tile takes it out; a paste of words is the editor\'s, a kind the agent cannot read is refused on its tile, and a drop of no image says so', async () => {
    sendImage.mockResolvedValue({ ok: true, name: kept(3) })
    renderComposer({ inAgent: true })
    drop([image('a.png'), image('b.png')])
    expect(tiles()).toHaveLength(2)
    fireEvent.click(screen.getByRole('button', { name: 'Remove image 1' }))
    expect(tiles()).toHaveLength(1)
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:image-1')
    // A copied page carries a picture of itself beside its words: the words go in the text.
    paste([image()], 'some words')
    expect(tiles()).toHaveLength(1)
    paste([image('scan.heic', 'image/heic')])
    expect(await screen.findByRole('img', { name: /^Image 2: HEIC is not an image the agent reads/ })).toBeTruthy()
    drop([new File(['x'], 'notes.txt', { type: 'text/plain' })])
    expect(screen.getByText('Only images go with a message.')).toBeTruthy()
  })

  test('the box keeps its images with its draft across a reload, and a cleared box hands them back for a restore', async () => {
    sendImage.mockResolvedValue({ ok: true, name: kept(4) })
    const ref = createRef<ComposerHandle>()
    renderComposer({ inAgent: true, draftKey: 'p1:run-1', ref })
    paste([image()])
    await waitFor(() => expect(JSON.parse(localStorage.getItem('oa.draft-attachments:p1:run-1') ?? '[]')).toEqual([kept(4)]))
    cleanup()
    renderComposer({ inAgent: true, draftKey: 'p1:run-1', ref })
    expect(screen.getByRole('list', { name: 'Images' }).querySelector('img')!.getAttribute('src')).toBe(`/_images/${kept(4)}`)
    let draft: ReturnType<ComposerHandle['clear']> | undefined
    act(() => void (draft = ref.current!.clear()))
    expect(draft!.attachments).toEqual([kept(4)])
    expect(tiles()).toHaveLength(0)
    expect(localStorage.getItem('oa.draft-attachments:p1:run-1')).toBeNull()
    act(() => ref.current!.restore(draft!))
    expect(tiles()).toHaveLength(1)
  })

  test('where no module keeps images, a box takes none: a pasted image stays out of it', () => {
    render(<Composer files={[]} onSubmit={vi.fn()} busy={false} submitLabel="Send" submitBusyLabel="Sending…" inAgent />)
    paste([image()])
    expect(tiles()).toHaveLength(0)
    expect(sendImage).not.toHaveBeenCalled()
  })

  test('a click on a tile shows the image large over the page; its X and Esc close it', async () => {
    sendImage.mockResolvedValue({ ok: true, name: kept(5) })
    renderComposer({ inAgent: true })
    paste([image()])
    fireEvent.click(tiles()[0]!)
    const large = await screen.findByRole('dialog', { name: 'Image' })
    expect(large.querySelector('img')!.getAttribute('src')).toBe('blob:image-1')
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Image' })).toBeNull())
    fireEvent.click(tiles()[0]!)
    await screen.findByRole('dialog', { name: 'Image' })
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Image' })).toBeNull())
  })
})

describe('files', () => {
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const keptImage = `${'1'.repeat(64)}.png`
  const keptFile = (name: string) => `${'2'.repeat(64)}/${name}`
  const drop = (files: File[]) => fireEvent.drop(box(), { dataTransfer: { files, types: ['Files'] } })
  const sendImage = vi.fn()
  const sendFile = vi.fn()
  const renderComposer = (over: Partial<Parameters<typeof Composer>[0]> = {}, maxBytes?: number) => {
    const onSubmit = vi.fn()
    render(
      <ModulesContext.Provider value={mountedOf({ options: { 'composer.attachments': [imageStore((_host, { data }) => sendImage(data.type)), fileStore((_host, file) => sendFile(file.name, file.data), maxBytes)] } })}>
        <Composer files={[]} onSubmit={onSubmit} busy={false} submitLabel="Send" submitBusyLabel="Sending…" {...over} />
      </ModulesContext.Provider>,
    )
    return { onSubmit }
  }

  beforeEach(() => {
    sendImage.mockReset()
    sendFile.mockReset()
    URL.createObjectURL = vi.fn(() => 'blob:image')
    URL.revokeObjectURL = vi.fn()
  })

  test('a dropped PDF is a tile beside the images, by its name and size, kept as it is; the send names both', async () => {
    sendImage.mockResolvedValue({ ok: true, name: keptImage })
    sendFile.mockResolvedValue({ ok: true, name: keptFile('spec.pdf') })
    const { onSubmit } = renderComposer({ inAgent: true })
    const pdf = new File(['%PDF-1.7 '.repeat(300)], 'spec.pdf', { type: 'application/pdf' })
    drop([new File([PNG], 'shot.png', { type: 'image/png' }), pdf])
    const row = screen.getByRole('list', { name: 'Attachments' })
    expect(box().contains(row)).toBe(true)
    expect(within(row).getByText('spec.pdf')).toBeTruthy()
    expect(within(row).getByText('2.6 KB')).toBeTruthy()
    await waitFor(() => expect(sendFile).toHaveBeenCalledWith('spec.pdf', pdf))
    expect(sendImage).toHaveBeenCalledWith('image/png')
    // Kept, it downloads from the store.
    expect((await screen.findByRole('link', { name: 'Download spec.pdf' })).getAttribute('href')).toBe(`/_files/${keptFile('spec.pdf')}`)
    expect(screen.queryByText('Only images go with a message.')).toBeNull()
    fireEvent.change(screen.getByLabelText('prompt'), { target: { value: 'Read these' } })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send' }).hasAttribute('disabled')).toBe(false))
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(onSubmit).toHaveBeenCalledWith('Read these', { later: false, attachments: [keptImage, keptFile('spec.pdf')] })
  })

  test('an image the agent cannot read goes as a file; one past the bound says so on its tile and holds the send until its X takes it out', async () => {
    sendFile.mockResolvedValue({ ok: true, name: keptFile('scan.heic') })
    const { onSubmit } = renderComposer({ inAgent: true }, 1024 * 1024)
    fireEvent.change(screen.getByLabelText('prompt'), { target: { value: 'Look' } })
    drop([new File(['heic'], 'scan.heic', { type: 'image/heic' })])
    await waitFor(() => expect(sendFile).toHaveBeenCalledWith('scan.heic', expect.any(File)))
    drop([new File([new Uint8Array(2 * 1024 * 1024)], 'logs.zip', { type: 'application/zip' })])
    expect(await screen.findByRole('group', { name: 'logs.zip: The file is larger than 1 MB' })).toBeTruthy()
    expect(sendFile).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: 'Send' }).hasAttribute('disabled')).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Remove logs.zip' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send' }).hasAttribute('disabled')).toBe(false))
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(onSubmit).toHaveBeenCalledWith('Look', { later: false, attachments: [keptFile('scan.heic')] })
  })

  describe('anywhere on the page', () => {
    const pdf = () => new File(['%PDF'], 'spec.pdf', { type: 'application/pdf' })
    const dragged = (files: File[] = []) => ({ dataTransfer: { files, types: ['Files'], dropEffect: 'none' } })
    const pasted = (text?: string) => ({ clipboardData: { files: [pdf()], types: [...(text !== undefined ? ['text/plain'] : []), 'Files'], getData: () => text ?? '' } })
    const tile = () => screen.queryByText('spec.pdf')
    const outside = (tag: string, overlay?: string) => {
      const element = document.createElement(tag)
      if (overlay !== undefined) element.dataset.overlay = overlay
      document.body.append(element)
      onTestFinished(() => element.remove())
      return element
    }
    beforeEach(() => sendFile.mockResolvedValue({ ok: true, name: keptFile('spec.pdf') }))

    test('files dragged over the page light the box, until they leave the window; dropped, they go with the message', async () => {
      renderComposer()
      // Not prevented, the browser would open the file in place of the dashboard.
      expect(fireEvent.dragOver(document.body, dragged())).toBe(false)
      expect(box().className).toContain('border-primary!')
      fireEvent.dragLeave(document.body, { relatedTarget: null })
      expect(box().className).not.toContain('border-primary!')
      fireEvent.dragOver(document.body, dragged())
      expect(fireEvent.drop(document.body, dragged([pdf()]))).toBe(false)
      expect(box().className).not.toContain('border-primary!')
      expect(tile()).toBeTruthy()
      await waitFor(() => expect(sendFile).toHaveBeenCalledTimes(1))
    })

    test('a file pasted with no field focused goes with the message; pasted into another field, or with words, it does not', async () => {
      renderComposer()
      expect(fireEvent.paste(outside('input'), pasted())).toBe(true)
      expect(fireEvent.paste(document.body, pasted('some words'))).toBe(true)
      expect(tile()).toBeNull()
      expect(fireEvent.paste(document.body, pasted())).toBe(false)
      expect(tile()).toBeTruthy()
      await waitFor(() => expect(sendFile).toHaveBeenCalledTimes(1))
    })

    test('nothing is added behind an open dialog, and a file dropped there does not open in place of the dashboard', () => {
      renderComposer()
      const dialog = outside('div', 'dialog')
      expect(fireEvent.dragOver(dialog, dragged())).toBe(false)
      expect(box().className).not.toContain('border-primary!')
      expect(fireEvent.drop(dialog, dragged([pdf()]))).toBe(false)
      fireEvent.paste(dialog, pasted())
      expect(tile()).toBeNull()
    })

    test("an image of the page itself, dragged, goes with the message only when dropped on the box", async () => {
      renderComposer()
      const image = outside('img')
      fireEvent.dragStart(image)
      expect(fireEvent.dragOver(document.body, dragged())).toBe(true)
      fireEvent.drop(document.body, dragged([pdf()]))
      expect(tile()).toBeNull()
      fireEvent.dragStart(image)
      fireEvent.drop(box(), dragged([pdf()]))
      expect(tile()).toBeTruthy()
      await waitFor(() => expect(sendFile).toHaveBeenCalledTimes(1))
    })
  })

  test('the box keeps its files with its draft across a reload, a tile each by its name', async () => {
    sendFile.mockResolvedValue({ ok: true, name: keptFile('report.pdf') })
    renderComposer({ inAgent: true, draftKey: 'p1:run-2' })
    drop([new File(['%PDF'], 'report.pdf', { type: 'application/pdf' })])
    await waitFor(() => expect(JSON.parse(localStorage.getItem('oa.draft-attachments:p1:run-2') ?? '[]')).toEqual([keptFile('report.pdf')]))
    cleanup()
    renderComposer({ inAgent: true, draftKey: 'p1:run-2' })
    expect(screen.getByRole('link', { name: 'Download report.pdf' }).getAttribute('href')).toBe(`/_files/${keptFile('report.pdf')}`)
  })
})
