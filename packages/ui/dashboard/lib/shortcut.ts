import { useEffect, useRef, useState, type FocusEvent, type KeyboardEvent as ReactKeyboardEvent } from 'react'

/** Whether the keyboard in front of the person is a Mac's, whose shortcuts are pressed with ⌘. */
const MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

/** The key a shortcut is pressed with, as that keyboard names it: ⌘ on a Mac, Ctrl elsewhere. */
export const MOD_KEY = MAC ? '⌘' : 'Ctrl'

/** A shortcut as that keyboard names it: `shortcut('B')` is ⌘B on a Mac, Ctrl+B elsewhere. */
export function shortcut(key: string): string {
  return MAC ? `${MOD_KEY}${key}` : `${MOD_KEY}+${key}`
}

/** Where a shortcut works, in the order the list of shortcuts shows them. */
export const SHORTCUT_PLACES = ['Anywhere', 'Jump', 'The message box', 'A working agent', 'A question', 'Saved prompts', 'Customizing the Overview'] as const

interface Shortcut {
  /** The keys that take it, exactly as `KeyboardEvent.key` names them (`k`, not `K`); `1-9` is any of those digits. The first is the one the list shows, but arrows, which it shows together (← →). */
  keys: readonly string[]
  /** Held with ⌘ or Ctrl, either on any keyboard; Shift and Alt held with it change nothing, but a shortcut held with Shift too (`shift`). */
  mod?: true
  /** Held with Shift. With ⌘ or Ctrl, the letter is taken in either case: a Mac's browser says `d` for ⌘⇧D, elsewhere `D`. */
  shift?: true
  /** Only where nothing is typed into: a key typed into a text field is that field's. */
  outsideFields?: true
  where: (typeof SHORTCUT_PLACES)[number]
  does: string
}

/** Every key the dashboard takes, read by the handlers that take them and by the list of shortcuts alike. */
export const SHORTCUTS = {
  jump: { keys: ['k'], mod: true, where: 'Anywhere', does: 'Jump to a session, a project, a page or a repo' },
  shortcuts: { keys: ['?'], outsideFields: true, where: 'Anywhere', does: 'Show the keyboard shortcuts' },
  sidebar: { keys: ['b'], mod: true, where: 'Anywhere', does: 'Hide or show the sidebar' },
  changesTab: { keys: ['d'], mod: true, shift: true, where: 'Anywhere', does: "On a session's page, open Changes in the side panel" },
  filesTab: { keys: ['f'], mod: true, shift: true, where: 'Anywhere', does: "On a session's page, open Files in the side panel" },
  newTab: { keys: ['Enter'], mod: true, where: 'Jump', does: 'Open the highlighted result in a new tab' },
  otherColumn: { keys: ['ArrowLeft', 'ArrowRight'], where: 'Jump', does: 'Go to the other column' },
  send: { keys: ['Enter'], where: 'The message box', does: 'Send. A working agent reads it at its next step' },
  newLine: { keys: ['Enter'], shift: true, where: 'The message box', does: 'Start a new line' },
  sendLater: { keys: ['Enter'], mod: true, where: 'The message box', does: 'Queue: a working agent reads it when its turn ends' },
  earlierMessage: { keys: ['ArrowUp'], where: 'The message box', does: 'Bring back the previous message of the session, when the box is empty' },
  laterMessage: { keys: ['ArrowDown'], where: 'The message box', does: 'Go to the next message, then back to the empty box' },
  stop: { keys: ['Escape'], where: 'A working agent', does: 'Stop the agent' },
  pick: { keys: ['1-9'], outsideFields: true, where: 'A question', does: 'Pick that answer' },
  answer: { keys: ['Enter'], mod: true, where: 'A question', does: 'Send the answer' },
  deletePrompt: { keys: ['Delete', 'Backspace'], where: 'Saved prompts', does: 'Delete the highlighted prompt' },
  savePrompt: { keys: ['Enter'], mod: true, where: 'Saved prompts', does: 'Save the prompt being written' },
  leaveCustomize: { keys: ['Escape'], where: 'Customizing the Overview', does: 'Finish customizing' },
} as const satisfies Record<string, Shortcut>

export type ShortcutId = keyof typeof SHORTCUTS

/** What a key handler is given, the DOM's event or React's. */
type KeyPress = Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'target'> & ({ isComposing: boolean } | { nativeEvent: { isComposing: boolean } })

/** Whether the target is a field that takes typed text. */
export function typedInto(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')
}

/**
 * What a key held with ⌘ or Ctrl types, for a shortcut. A keyboard of another script (Cyrillic, Greek, Hebrew,
 * Arabic, Thai) types none of a shortcut's letters: its key is then the letter a Latin keyboard has there, which is
 * also printed on it. A keyboard that types Latin letters is taken at its word, wherever it has them (AZERTY, Dvorak),
 * in the case Shift gives: with Caps Lock on, Ctrl+K comes as `K`.
 */
function keyOf(event: KeyPress): string {
  if (/^[a-z]$/i.test(event.key)) return event.shiftKey ? event.key.toUpperCase() : event.key.toLowerCase()
  // Which key of the keyboard it is, whatever it types: `KeyK`.
  const letter = 'code' in event ? /^Key([A-Z])$/.exec(String(event.code))?.[1] : undefined
  if (letter === undefined || event.altKey || !/^[\p{L}\p{M}]$/u.test(event.key) || /^\p{Script=Latin}$/u.test(event.key)) return event.key
  return event.shiftKey ? letter : letter.toLowerCase()
}

/** Whether this key press is the shortcut `id`. A key pressed to compose a character is never one. */
export function pressed(event: KeyPress, id: ShortcutId): boolean {
  const shortcut: Shortcut = SHORTCUTS[id]
  if ('nativeEvent' in event ? event.nativeEvent.isComposing : event.isComposing) return false
  const typed = shortcut.mod ? keyOf(event) : event.key
  const letter = shortcut.mod && shortcut.shift ? typed.toLowerCase() : typed
  const key = shortcut.keys.some(k => (k === '1-9' ? /^[1-9]$/.test(event.key) : k === letter))
  if (!key || (shortcut.outsideFields && typedInto(event.target))) return false
  if (shortcut.mod) return (event.metaKey || event.ctrlKey) && (!shortcut.shift || event.shiftKey)
  // A named key says Shift apart; a character's Shift is how it is typed.
  if (event.key.length > 1 && event.shiftKey !== (shortcut.shift ?? false)) return false
  return !event.metaKey && !event.ctrlKey && !event.altKey
}

/** The character a key press types, or none: a named key, a key held with ⌘, Ctrl or Alt, or one pressed to compose. */
export function typedCharacter(event: KeyPress): string | undefined {
  if ('nativeEvent' in event ? event.nativeEvent.isComposing : event.isComposing) return undefined
  return event.key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey ? event.key : undefined
}

/** The arrows, as their caps write them. */
const ARROWS: Record<string, string> = { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→' }

/** The keys of a shortcut as this keyboard writes them, one cap each: ⌘ K on a Mac, Ctrl K elsewhere. */
export function shortcutKeys(id: ShortcutId): string[] {
  const shortcut: Shortcut = SHORTCUTS[id]
  const keys = shortcut.keys.every(key => key in ARROWS) ? shortcut.keys : shortcut.keys.slice(0, 1)
  const cap = (key: string) => (key === '1-9' ? '1–9' : key === 'Escape' ? 'Esc' : (ARROWS[key] ?? (key.length === 1 ? key.toUpperCase() : key)))
  return [...(shortcut.mod ? [MOD_KEY] : []), ...(shortcut.shift ? [MAC ? '⇧' : 'Shift'] : []), ...keys.map(cap)]
}

/**
 * Whether anything is open over the page, a hint aside: a key pressed then is the open thing's.
 * Each popup of the kit says its kind in `data-overlay`; one playing its closing motion is closed.
 */
export function overlayOpen(): boolean {
  return document.querySelector('[data-overlay]:not([data-overlay="hint"]):not([data-closed])') !== null
}

/**
 * Run `run` at the shortcut `id`, pressed anywhere on the page: not while anything is open over
 * it, nor when what has the focus took the key itself.
 */
export function useShortcut(id: ShortcutId, run: () => void): void {
  const latest = useRef(run)
  latest.current = run
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !pressed(event, id) || overlayOpen()) return
      event.preventDefault()
      latest.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [id])
}

/** Whether the key is ⌘ or Ctrl itself, either on any keyboard, as `pressed` takes either. */
const isMod = (key: string) => key === 'Meta' || key === 'Control'

/**
 * Whether ⌘ or Ctrl is held down, alone, in what `inside` says is the text: the handlers go on an
 * element around it, and count only the keys pressed there. It shows what a press of Enter would do
 * now, so it ends at the first other key pressed with it (Enter aside): that was another shortcut
 * (⌘C, ⌘V, ⌘Z), which must not make it blink, and it stays ended until the key is pressed again. Held with
 * Shift or Alt, it is not shown either: those are other shortcuts. It ends too when the text loses
 * the keyboard, the window does, or the tab is hidden, whose let-go the page would never see.
 */
export function useModHeld(inside: (target: EventTarget | null) => boolean): {
  held: boolean
  handlers: { onKeyDown: (event: ReactKeyboardEvent) => void; onKeyUp: (event: ReactKeyboardEvent) => void; onBlur: (event: FocusEvent) => void }
} {
  const [held, setHeld] = useState(false)
  // Another key went with it: not shown again before it is let go.
  const otherKey = useRef(false)
  useEffect(() => {
    if (!held) return
    const letGo = () => setHeld(false)
    const onVisibility = () => document.visibilityState === 'hidden' && letGo()
    window.addEventListener('blur', letGo)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('blur', letGo)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [held])
  return {
    held,
    handlers: {
      onKeyDown: event => {
        if (!inside(event.target)) return
        if (isMod(event.key)) {
          // A fresh press starts over, even after a let-go the page never saw (⌘Tab away and back).
          otherKey.current = (event.repeat && otherKey.current) || event.shiftKey || event.altKey
          setHeld(!otherKey.current)
        } else if (event.key !== 'Enter' && (event.metaKey || event.ctrlKey)) {
          otherKey.current = true
          setHeld(false)
        }
      },
      onKeyUp: event => {
        if (isMod(event.key)) setHeld(false)
      },
      onBlur: event => {
        if (inside(event.target)) setHeld(false)
      },
    },
  }
}
