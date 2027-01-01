import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Play } from 'lucide-react'
import { OpenAgentDown, hoverTooltip, openMenu } from '@openagt/ui/module/testing'
import { StartSessionButton } from './StartSessionButton.js'
import { configureFirst } from './test-host.js'

const MENU = 'Other ways to run this'

const onStart = vi.fn()
const onConfigure = vi.fn()

/** The button with every required prop filled in; a test overrides only what it asserts on. */
const renderButton = (props: Partial<Parameters<typeof StartSessionButton>[0]> = {}) =>
  render(
    <StartSessionButton
      icon={<Play className="h-3 w-3" aria-hidden />}
      label="Run now"
      menuAriaLabel={MENU}
      tooltip="Starts one agent."
      onStart={onStart}
      onConfigure={onConfigure}
      {...props}
    />,
  )

beforeEach(() => {
  onStart.mockReset()
  onConfigure.mockReset()
})
afterEach(cleanup)

describe('StartSessionButton (#1507)', () => {
  test('the two halves, and a control the start counts on, are one group: one control, not buttons side by side', () => {
    renderButton({ leading: <input aria-label="How many" /> })
    const group = screen.getByRole('group')
    expect([...group.children].map(child => child.getAttribute('aria-label') ?? child.textContent)).toEqual(['How many', 'Run now', MENU])
  })

  test('a menu holds the surface\'s other choices above Configure first', async () => {
    const onQueue = vi.fn()
    renderButton({ moreItems: [{ label: 'Queue work', description: 'Later.', onSelect: onQueue }] })
    await openMenu(screen.getByRole('button', { name: MENU }))
    fireEvent.click(await screen.findByText('Queue work'))
    expect(onQueue).toHaveBeenCalledOnce()
    expect(onStart).not.toHaveBeenCalled()
  })

  test('the primary half starts it, and opens no launcher', () => {
    renderButton()
    fireEvent.click(screen.getByRole('button', { name: 'Run now' }))
    expect(onStart).toHaveBeenCalledTimes(1)
    expect(onConfigure).not.toHaveBeenCalled()
  })

  test('Configure first, then run opens the launcher instead of starting anything', async () => {
    renderButton()
    await configureFirst(MENU)
    expect(onConfigure).toHaveBeenCalledTimes(1)
    expect(onStart).not.toHaveBeenCalled()
  })

  test('a start in flight shuts the primary half and leaves the chevron open', async () => {
    renderButton({ busy: true })
    expect((screen.getByRole('button', { name: 'Run now' }) as HTMLButtonElement).disabled).toBe(true)
    // Going to look at the settings is not a start, and being unable to because a start is in
    // flight would be the opposite of the point.
    const chevron = screen.getByRole('button', { name: MENU })
    expect((chevron as HTMLButtonElement).disabled).toBe(false)
    await configureFirst(MENU)
    expect(onConfigure).toHaveBeenCalledTimes(1)
  })

  test('while OpenAgent is not answering, the primary half is off and starts nothing, and the chevron still opens the launcher', async () => {
    render(
      <OpenAgentDown>
        <StartSessionButton
          icon={<Play className="h-3 w-3" aria-hidden />}
          label="Run now"
          menuAriaLabel={MENU}
          tooltip="Starts one agent."
          configureDescription="…"
          onStart={onStart}
          onConfigure={onConfigure}
        />
      </OpenAgentDown>,
    )
    const press = screen.getByRole('button', { name: 'Run now' }) as HTMLButtonElement
    expect(press.disabled).toBe(true)
    fireEvent.click(press)
    expect(onStart).not.toHaveBeenCalled()
    expect((screen.getByRole('button', { name: MENU }) as HTMLButtonElement).disabled).toBe(false)
    await configureFirst(MENU)
    expect(onConfigure).toHaveBeenCalledTimes(1)
  })

  test('nothing to act on shuts both halves: there is no launcher to open either', () => {
    renderButton({ disabled: true })
    expect((screen.getByRole('button', { name: 'Run now' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: MENU }) as HTMLButtonElement).disabled).toBe(true)
  })

  test('only the button whose own start is in flight reads as busy', () => {
    const { rerender } = renderButton()
    expect(screen.getByRole('button', { name: 'Run now' })).toBeTruthy()
    rerender(
      <StartSessionButton
        icon={<Play className="h-3 w-3" aria-hidden />}
        label="Run now"
        menuAriaLabel={MENU}
        tooltip="Starts one agent."
        configureDescription="…"
        onStart={onStart}
        onConfigure={onConfigure}
        busy
        starting
      />,
    )
    expect(screen.getByRole('button', { name: 'Starting…' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Run now' })).toBeNull()
  })

  test('the menu entry says what it opens, or the caller’s own description of it', async () => {
    const { unmount } = renderButton()
    await openMenu(screen.getByRole('button', { name: MENU }))
    expect(await screen.findByText('Opens a new session with the prompt filled in. It starts when you send it.')).toBeTruthy()
    unmount()
    renderButton({ configureDescription: 'One agent only.' })
    await openMenu(screen.getByRole('button', { name: MENU }))
    expect(await screen.findByText('One agent only.')).toBeTruthy()
  })

  test('an icon-only button keeps a name of its own, and so does its chevron', async () => {
    // The dense rows (the queue card, the ticket list) have no room for a label, and a control
    // with only an icon is nameless to a screen reader without this.
    renderButton({ label: undefined, ariaLabel: 'Start work on Do the thing' })
    const start = screen.getByRole('button', { name: 'Start work on Do the thing' })
    expect(start).toBeTruthy()
    expect(screen.getByRole('button', { name: MENU })).toBeTruthy()
    // The hover still says what the click costs, label or no label.
    expect((await hoverTooltip(start)).textContent).toBe('Starts one agent.')
  })
})
