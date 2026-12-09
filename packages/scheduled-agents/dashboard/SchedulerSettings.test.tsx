import { afterEach, describe, expect, test } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ModuleHostContext, forgetRemembered, type ModuleCommandResult, type ModuleHost, type UiProject } from '@openagt/ui/module'
import { SchedulerSettings } from './SchedulerSettings.js'
import { hostAnswering } from './fixtures.js'

const GEMSTACK = { id: 'p1', name: 'gemstack', remote: 'github.com/me/project' }
const OTHER = { id: 'p2', name: 'other' }

function show(host: ModuleHost, projects: UiProject[] = [GEMSTACK]) {
  return render(
    <ModuleHostContext.Provider value={host}>
      <SchedulerSettings projects={projects} />
    </ModuleHostContext.Provider>,
  )
}

/** A host whose server part reads the person's line as `line` and answers each save by `saved`. */
function scheduler(line = 7, saved: (points: unknown) => ModuleCommandResult = points => ({ ok: true, output: points })) {
  const answers = hostAnswering(() => ({ ok: true, output: line }))
  answers.call.mockImplementation(async (_projectId: string, name: string, input: object) => (name === 'saveSpendOffset' ? saved((input as { points: unknown }).points) : { ok: true, output: line }))
  return answers
}

/** The points each save asked for, in order. */
function saves(call: ReturnType<typeof scheduler>['call']): unknown[] {
  return call.mock.calls.filter(([, name]) => name === 'saveSpendOffset').map(([, , input]) => (input as { points: unknown }).points)
}

afterEach(() => {
  cleanup()
  forgetRemembered()
})

describe('Settings → Scheduler', () => {
  test('no project with the package, no section', () => {
    const { host } = scheduler()
    const { container } = show(host, [])
    expect(container.textContent).toBe('')
  })

  test('while the line is read, the section says so', async () => {
    const { host, call } = scheduler()
    call.mockImplementation(() => new Promise<ModuleCommandResult>(() => {}))
    show(host, [{ id: 'p3', name: 'slow' }])
    expect(screen.getByText('Loading…')).toBeTruthy()
    expect(screen.queryByLabelText('Spend offset')).toBeNull()
  })

  test("the section holds the person's line alone, read in the first project: no scheduled command is listed, switched or given a publish level here", async () => {
    const { host, call } = scheduler()
    show(host, [GEMSTACK, OTHER])
    expect(((await screen.findByLabelText('Spend offset')) as HTMLInputElement).value).toBe('7')
    expect(call).toHaveBeenCalledWith('p1', 'spendOffset', {})
    expect(call.mock.calls.some(([projectId]) => projectId === 'p2')).toBe(false)
    expect(screen.getByText(/Where your automations stop on each of your accounts\. What a project starts by itself is on the/)).toBeTruthy()
    fireEvent.click(screen.getByRole('link', { name: 'Automations page' }))
    expect(host.openPage).toHaveBeenCalledWith('automations')
    expect(screen.getByText(/The handle on the usage card moves the same number/)).toBeTruthy()
    expect(screen.queryByRole('checkbox')).toBeNull()
    expect(screen.queryByRole('combobox')).toBeNull()
  })

  test('a line in tenths is a valid number of the field, and the arrows step it by a tenth', async () => {
    const { host } = scheduler(7.1)
    show(host)
    const offset = (await screen.findByLabelText('Spend offset')) as HTMLInputElement
    expect(offset.validity.valid).toBe(true)
    offset.stepUp()
    expect(offset.value).toBe('7.2')
  })

  test('a typed line is saved once it rests, held to the reach of the handle', async () => {
    const { host, call } = scheduler(7.1428)
    show(host, [GEMSTACK, OTHER])
    const offset = (await screen.findByLabelText('Spend offset')) as HTMLInputElement
    expect(offset.value).toBe('7.1')
    // A minus sign alone is no number yet: it stays in the field and saves nothing.
    fireEvent.change(offset, { target: { value: '-' } })
    fireEvent.change(offset, { target: { value: '-2' } })
    fireEvent.change(offset, { target: { value: '-200' } })
    fireEvent.blur(offset)
    expect(offset.value).toBe('-50')
    // Typing is several changes: only the resting value is saved, in the first project.
    await waitFor(() => expect(saves(call)).toEqual([-50]))
    expect(call).toHaveBeenCalledWith('p1', 'saveSpendOffset', { points: -50 })
  })

  test('a line that was saved says so, until it is changed again', async () => {
    const { host } = scheduler()
    show(host)
    const offset = (await screen.findByLabelText('Spend offset')) as HTMLInputElement
    fireEvent.change(offset, { target: { value: '20' } })
    expect((await screen.findByRole('status')).textContent).toBe('Saved.')
    fireEvent.change(offset, { target: { value: '21' } })
    expect(screen.queryByRole('status')).toBeNull()
  })

  test('a save that was refused says why, and the number shown is the saved one again', async () => {
    const { host } = scheduler(7, () => ({ ok: false, error: 'a line is a number of percentage points' }))
    show(host)
    const offset = (await screen.findByLabelText('Spend offset')) as HTMLInputElement
    fireEvent.change(offset, { target: { value: '20' } })
    fireEvent.blur(offset)
    expect((await screen.findByRole('alert')).textContent).toBe('The spend offset was not saved: a line is a number of percentage points')
    expect(offset.value).toBe('7')
  })

  test('a save that could not even be asked says why, and the next one still saves', async () => {
    let down = true
    const { host, call } = scheduler(7, points => {
      if (down) throw new Error('Failed to fetch')
      return { ok: true, output: points }
    })
    show(host)
    const offset = (await screen.findByLabelText('Spend offset')) as HTMLInputElement
    fireEvent.change(offset, { target: { value: '20' } })
    expect((await screen.findByRole('alert', undefined, { timeout: 3000 })).textContent).toBe('The spend offset was not saved: Failed to fetch')
    down = false
    fireEvent.change(offset, { target: { value: '21' } })
    await waitFor(() => expect(saves(call)).toEqual([20, 21]), { timeout: 3000 })
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  })

  test('a line that cannot be read says so, with no number to show', async () => {
    const { host, call } = scheduler()
    call.mockImplementation(async () => ({ ok: false, error: 'not inside a git repository' }))
    show(host)
    expect((await screen.findByRole('alert')).textContent).toBe('Your line could not be read.')
    expect(screen.queryByLabelText('Spend offset')).toBeNull()
  })
})
