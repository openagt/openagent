import { createElement, type ReactNode } from 'react'
import { vi } from 'vitest'

// jsdom lays nothing out, and the library behind the resizable panes beside a session
// (`pages/components/ui/resizable`) measures its panels as they come to the page. In its place: plain elements that say what they
// were given. A group keeps the callback it would call after a person dragged a line, as
// `layoutChanged` on its element, for a test to call.
vi.mock('react-resizable-panels', () => {
  type Props = Record<string, unknown> & { children?: ReactNode }
  return {
    Group: ({ children, orientation, className, disabled, onLayoutChanged }: Props) =>
      createElement('div', { 'data-group': '', 'data-orientation': orientation, 'data-disabled': disabled ? '' : undefined, className, ref: (el: HTMLElement | null) => void (el && Object.assign(el, { layoutChanged: onLayoutChanged })) }, children),
    Panel: ({ children, id, defaultSize, className }: Props) => createElement('div', { 'data-panel': '', id, 'data-default-size': defaultSize, className }, children),
    Separator: ({ children, className, 'aria-label': label }: Props) => createElement('div', { role: 'separator', 'data-separator': '', 'aria-label': label, className }, children),
  }
})
