import { useRef, useState, type ReactNode } from 'react'
import { screen, waitFor } from '@testing-library/react'
import { openMenu } from '@openagt/ui/module/testing'
import { BoxMenu, BoxMenuContext } from './BoxMenu.js'

// What a test of a line of the message box's menu needs (`@openagt/sessions-ui/parts/testing`, which
// `moduleTests` of `@openagt/ui/vite` resolves): the menu around it, and a way to its rows.

/** A box with no module's controls in it: its menu stays mounted shut, as a box with controls keeps it. */
const NO_CONTROLS = { in: 'launcher', options: {}, defaults: {}, onChange: () => {}, busy: false } as const

/**
 * The one button under a message box around `lines` of its menu's "This session" (BoxMenu.tsx): a
 * line is a part of that menu, kept mounted with it shut as a module's line is, so what it says and
 * a dialog it opens outlive the menu. `said` is what the button's hover says.
 */
export function GearMenu({ lines, said = '', warn, busy = false }: { lines: ReactNode; said?: string; warn?: boolean; busy?: boolean }) {
  return <BoxMenu setup={{ lines, said, warn }} controls={NO_CONTROLS} busy={busy} />
}

/**
 * A part of the box's menu as a module draws it there (`useBoxMenu`), with no menu around it: a
 * button "Box menu" stands for the menu's own, open while `aria-expanded`, and for where the menu
 * gives the focus back; a part that shuts the menu un-presses it. Open at first.
 */
export function InBoxMenu({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(true)
  const button = useRef<HTMLButtonElement>(null)
  return (
    <BoxMenuContext.Provider value={{ open, close: () => setOpen(false), back: button }}>
      <button ref={button} type="button" aria-expanded={open} onClick={() => setOpen(true)}>
        Box menu
      </button>
      {children}
    </BoxMenuContext.Provider>
  )
}

/** The button under the box, which opens its menu. */
export const gear = (): HTMLElement => screen.getByRole('button', { name: /^Session setup/ })

/** The names of the rows whose picks are still being read, in their order: each stands in its place with a loading icon. */
export const loadingLines = (): (string | undefined)[] => [...document.querySelectorAll<HTMLElement>('[data-setup-line][aria-busy=true]')].map(row => row.dataset.setupLine)

/**
 * Open the box's menu and hand back its row named `label` ("Agent profile", "When it finishes"), once
 * its picks are read: the row's own words are its label, then its value ("Agent profile: Default").
 */
export async function setupLine(label: string): Promise<HTMLElement> {
  await openMenu(gear())
  return await waitFor(() => {
    const line = [...document.querySelectorAll<HTMLElement>('[data-setup-line]')].find(row => row.dataset.setupLine === label && row.getAttribute('aria-busy') !== 'true' && row.closest('[hidden]') === null)
    if (!line) throw new Error(`the box's menu has no "${label}" row`)
    return line
  })
}

/** The press of the row named `label` that opens its list, or does what it says. */
export async function linePress(label: string): Promise<HTMLElement> {
  const line = await setupLine(label)
  // The pick that opens the row's list first: a chip before it is a press of its own.
  const press = line.querySelector<HTMLElement>('[aria-haspopup], [role="combobox"]') ?? line.querySelector<HTMLElement>('button')
  if (!press) throw new Error(`the "${label}" row has no press`)
  return press
}

/** Open the list of the row named `label`, and hand the row back. */
export async function openSetupLine(label: string): Promise<HTMLElement> {
  await openMenu(await linePress(label))
  return await setupLine(label)
}
