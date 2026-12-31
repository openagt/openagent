import { afterEach, describe, expect, test, vi } from 'vitest'
import { pressed, SHORTCUTS, type ShortcutId } from './shortcut.js'

// The keyboard is read once, as the module loads: each platform loads it afresh.
async function onPlatform(platform: string): Promise<typeof import('./shortcut.js')> {
  vi.spyOn(Navigator.prototype, 'platform', 'get').mockReturnValue(platform)
  vi.resetModules()
  return import('./shortcut.js')
}

afterEach(() => vi.restoreAllMocks())

describe('a shortcut as the keyboard in front of the person names it', () => {
  test.each([
    ['MacIntel', '⌘', '⌘B'],
    ['iPhone', '⌘', '⌘B'],
    ['iPad', '⌘', '⌘B'],
    ['Linux x86_64', 'Ctrl', 'Ctrl+B'],
    ['Win32', 'Ctrl', 'Ctrl+B'],
  ])('on %s the key is %s, and B with it is %s', async (platform, key, withB) => {
    const { MOD_KEY, shortcut } = await onPlatform(platform)
    expect(MOD_KEY).toBe(key)
    expect(shortcut('B')).toBe(withB)
  })

  test.each([
    ['MacIntel', 'sidebar', ['⌘', 'B']],
    ['Linux x86_64', 'sidebar', ['Ctrl', 'B']],
    ['MacIntel', 'newLine', ['⇧', 'Enter']],
    ['Win32', 'newLine', ['Shift', 'Enter']],
    ['Win32', 'pick', ['1–9']],
    ['Win32', 'stop', ['Esc']],
    ['Win32', 'shortcuts', ['?']],
    ['Win32', 'otherColumn', ['←', '→']],
  ] as const)('on %s, %s is written %j', async (platform, id, keys) => {
    const { shortcutKeys } = await onPlatform(platform)
    expect(shortcutKeys(id)).toEqual(keys)
  })
})

/** A key pressed on `target`, the body unless said. */
function press(init: KeyboardEventInit, target: EventTarget = document.body): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { bubbles: true, ...init })
  Object.defineProperty(event, 'target', { value: target })
  return event
}

describe('which key press is which shortcut', () => {
  test('⌘ or Ctrl is taken on any keyboard, as the keys always were', () => {
    expect(pressed(press({ key: 'b', metaKey: true }), 'sidebar')).toBe(true)
    expect(pressed(press({ key: 'b', ctrlKey: true }), 'sidebar')).toBe(true)
    expect(pressed(press({ key: 'b' }), 'sidebar')).toBe(false)
    // Ctrl+Shift+B is the browser's own, as it was.
    expect(pressed(press({ key: 'B', ctrlKey: true, shiftKey: true }), 'sidebar')).toBe(false)
  })

  test('with Caps Lock on, the letter comes as a capital and the shortcut is the same', () => {
    expect(pressed(press({ key: 'K', code: 'KeyK', ctrlKey: true }), 'jump')).toBe(true)
    expect(pressed(press({ key: 'B', code: 'KeyB', metaKey: true }), 'sidebar')).toBe(true)
    // Shift takes it back: Ctrl+Shift+B stays the browser's own.
    expect(pressed(press({ key: 'b', code: 'KeyB', ctrlKey: true, shiftKey: true }), 'sidebar')).toBe(false)
  })

  test('a keyboard of another script presses the key its letter is on: Russian, Greek, Hebrew, Thai', () => {
    expect(pressed(press({ key: 'л', code: 'KeyK', ctrlKey: true }), 'jump')).toBe(true)
    expect(pressed(press({ key: 'β', code: 'KeyB', metaKey: true }), 'sidebar')).toBe(true)
    expect(pressed(press({ key: 'נ', code: 'KeyB', ctrlKey: true }), 'sidebar')).toBe(true)
    // Thai's is a vowel sign, no letter of its own.
    expect(pressed(press({ key: 'ิ', code: 'KeyB', ctrlKey: true }), 'sidebar')).toBe(true)
    expect(pressed(press({ key: 'В', code: 'KeyD', ctrlKey: true, shiftKey: true }), 'changesTab')).toBe(true)
    // Ctrl+Shift+B stays the browser's own there too, and a letter alone is typed.
    expect(pressed(press({ key: 'И', code: 'KeyB', ctrlKey: true, shiftKey: true }), 'sidebar')).toBe(false)
    expect(pressed(press({ key: 'л', code: 'KeyK' }), 'jump')).toBe(false)
  })

  test('a keyboard that types Latin letters is taken at its word, wherever it has them', () => {
    // Dvorak's K is where QWERTY has V, and its B where QWERTY has N.
    expect(pressed(press({ key: 'k', code: 'KeyV', ctrlKey: true }), 'jump')).toBe(true)
    expect(pressed(press({ key: 't', code: 'KeyK', ctrlKey: true }), 'jump')).toBe(false)
    expect(pressed(press({ key: 'ı', code: 'KeyB', ctrlKey: true }), 'sidebar')).toBe(false)
    // Ctrl with Alt is how some keyboards type a sign.
    expect(pressed(press({ key: 'л', code: 'KeyK', ctrlKey: true, altKey: true }), 'jump')).toBe(false)
  })

  test('Enter sends, Shift+Enter is a new line, ⌘Enter sends for later, and each is only itself', () => {
    expect(pressed(press({ key: 'Enter' }), 'send')).toBe(true)
    expect(pressed(press({ key: 'Enter', shiftKey: true }), 'send')).toBe(false)
    expect(pressed(press({ key: 'Enter', altKey: true }), 'send')).toBe(false)
    expect(pressed(press({ key: 'Enter', ctrlKey: true }), 'send')).toBe(false)
    expect(pressed(press({ key: 'Enter', shiftKey: true }), 'newLine')).toBe(true)
    expect(pressed(press({ key: 'Enter', metaKey: true }), 'sendLater')).toBe(true)
  })

  test('← and → are the jump’s other column, but held with another key', () => {
    expect(pressed(press({ key: 'ArrowLeft' }), 'otherColumn')).toBe(true)
    expect(pressed(press({ key: 'ArrowRight' }), 'otherColumn')).toBe(true)
    // Shift+← selects in the field, ⌘← and Alt+← go to its start or a word back, Ctrl+← too.
    for (const held of ['shiftKey', 'metaKey', 'ctrlKey', 'altKey'] as const) expect(pressed(press({ key: 'ArrowLeft', [held]: true }), 'otherColumn')).toBe(false)
  })

  test('a key pressed to compose a character is no shortcut', () => {
    expect(pressed(press({ key: 'Enter', isComposing: true }), 'send')).toBe(false)
    expect(pressed(press({ key: 'b', ctrlKey: true, isComposing: true }), 'sidebar')).toBe(false)
  })

  test('? and a digit typed into a field are the field’s; outside one they are shortcuts', () => {
    const field = document.createElement('textarea')
    // The message box's editor, as a browser has it (jsdom knows no `isContentEditable`).
    const editor = Object.defineProperty(document.createElement('div'), 'isContentEditable', { value: true })
    expect(pressed(press({ key: '?', shiftKey: true }), 'shortcuts')).toBe(true)
    expect(pressed(press({ key: '?', shiftKey: true }, field), 'shortcuts')).toBe(false)
    expect(pressed(press({ key: '?', shiftKey: true }, editor), 'shortcuts')).toBe(false)
    expect(pressed(press({ key: '3' }), 'pick')).toBe(true)
    expect(pressed(press({ key: '0' }), 'pick')).toBe(false)
    expect(pressed(press({ key: '3' }, field), 'pick')).toBe(false)
  })
})

// Every source file of the dashboard and of its pages of sessions, read as text: what a handler takes is read off it.
const PAGES = '../../../sessions/dashboard/pages'
const SOURCES = import.meta.glob<string>(['../**/*.{ts,tsx}', '../../../sessions/dashboard/pages/**/*.{ts,tsx}', '!../**/*.test.{ts,tsx}', '!../../../sessions/dashboard/pages/**/*.test.{ts,tsx}', '!../**/node_modules/**'], { query: '?raw', import: 'default', eager: true })

describe('the table holds every key the dashboard takes', () => {
  test('the sources are read', () => {
    expect(Object.keys(SOURCES)).toEqual(expect.arrayContaining(['../App.tsx', `${PAGES}/components/PromptEditor.tsx`]))
  })

  test('no handler reads ⌘ or Ctrl but through the table; a click’s own (in-place.ts) is no key', () => {
    const reading = Object.entries(SOURCES)
      .filter(([file, text]) => /\b(metaKey|ctrlKey)\b/.test(text) && !['./shortcut.ts', './in-place.ts'].includes(file))
      .map(([file]) => file)
    expect(reading).toEqual([])
  })

  test('every key listened for on the whole page is matched against the table; the Vimium workaround only notes an Esc that reached the page, and takes none', () => {
    const unmatched = Object.entries(SOURCES)
      .filter(([file, text]) => /addEventListener\(\s*['"]keydown['"]/.test(text) && !/\bpressed\(/.test(text) && file !== './vimium-escape.ts')
      .map(([file]) => file)
    expect(unmatched).toEqual([])
  })

  test('every shortcut in the table is taken by a handler, but the new line, which the message box’s editor takes itself, a question’s, which the card of the module that asks takes (ask’s), and the save of a prompt, which the dialog of the module that saves prompts takes (saved-prompts’)', () => {
    const all = Object.values(SOURCES).join('\n')
    const untaken = (Object.keys(SHORTCUTS) as ShortcutId[]).filter(id => !new RegExp(`(pressed\\([^)]*|useShortcut\\()'${id}'`).test(all))
    expect(untaken).toEqual(['newLine', 'pick', 'answer', 'savePrompt'])
  })
})
