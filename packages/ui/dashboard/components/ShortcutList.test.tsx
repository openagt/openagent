import { afterEach, expect, test, vi } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

/** The list as a keyboard of `platform` shows it: the keys are read once, as the module loads. */
async function listOn(platform: string): Promise<void> {
  vi.spyOn(Navigator.prototype, 'platform', 'get').mockReturnValue(platform)
  vi.resetModules()
  const { ShortcutList } = await import('./ShortcutList.js')
  render(<ShortcutList />)
}

/** Each row of the group headed `place`: what it does, then its keys. */
function rows(place: string): string[] {
  const group = screen.getByRole('region', { name: place })
  return within(group)
    .getAllByRole('listitem')
    .map(row => `${row.firstChild?.textContent} = ${[...row.querySelectorAll('kbd kbd')].map(cap => cap.textContent).join(' ')}`)
}

test('every shortcut is listed under where it works, with its keys as the keyboard writes them', async () => {
  await listOn('Linux x86_64')
  expect(screen.getAllByRole('heading').map(h => h.textContent)).toEqual(['Anywhere', 'Jump', 'The message box', 'A working agent', 'A question', 'Saved prompts', 'Customizing the Overview', 'Settings'])
  expect(rows('Anywhere')).toEqual(['Jump to a run, a project or a page = Ctrl K', 'Show the keyboard shortcuts = ?', 'Hide or show the sidebar = Ctrl B', 'Open Changes in the side panel = Ctrl Shift D', 'Open Files in the side panel = Ctrl Shift F'])
  expect(rows('Jump')).toEqual(['Open the marked place in a new tab = Ctrl Enter', 'Mark the row beside it, in the other column = ← →'])
  expect(rows('The message box')).toEqual(['Send; to a working agent, read at its next step = Enter', 'Start a new line = Shift Enter', 'Queue: read by a working agent after its turn = Ctrl Enter', "Bring back the session's message sent before, from an empty box = ↑", 'Go back to the message sent after it, then to the empty box = ↓'])
  expect(rows('A question')).toEqual(['Pick that answer = 1–9', 'Send the answer = Ctrl Enter'])
  expect(rows('Settings')).toEqual(['Leave Settings, for the page it was opened from = Esc'])
})

test('on a Mac the keys are ⌘ and ⇧', async () => {
  await listOn('MacIntel')
  expect(rows('The message box')).toEqual(['Send; to a working agent, read at its next step = Enter', 'Start a new line = ⇧ Enter', 'Queue: read by a working agent after its turn = ⌘ Enter', "Bring back the session's message sent before, from an empty box = ↑", 'Go back to the message sent after it, then to the empty box = ↓'])
})
