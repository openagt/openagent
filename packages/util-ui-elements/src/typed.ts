/** What a key handler is given, the DOM's event or React's. */
export type KeyPress = Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'target'> & ({ isComposing: boolean } | { nativeEvent: { isComposing: boolean } })

/** Whether the target is a field that takes typed text. */
export function typedInto(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')
}

/** The character a key press types, or none: a named key, a key held with ⌘, Ctrl or Alt, or one pressed to compose. */
export function typedCharacter(event: KeyPress): string | undefined {
  if ('nativeEvent' in event ? event.nativeEvent.isComposing : event.isComposing) return undefined
  return event.key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey ? event.key : undefined
}
