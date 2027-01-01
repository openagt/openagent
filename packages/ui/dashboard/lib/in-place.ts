import type { MouseEvent } from 'react'

/** A click that goes where it is pressed: a plain left click. Any other (Ctrl, ⌘, Shift, Alt) opens a tab or a window beside the page, which stays as it is. */
export function isPlainClick(event: Pick<MouseEvent, 'button' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'>): boolean {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey
}

/** A link the dashboard follows itself: a plain left click sessions `go`, any other click is the browser's. */
export function inPlace<T extends Element>(go: (event: MouseEvent<T>) => void): (event: MouseEvent<T>) => void {
  return event => {
    if (event.defaultPrevented || !isPlainClick(event)) return
    event.preventDefault()
    go(event)
  }
}
