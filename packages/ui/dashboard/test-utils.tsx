import type { Mounted } from './lib/use-modules.js'
import type { UiMarkdownProps, UiRender } from './module/index.js'

// The box's menu and its rows, a tooltip's hover and a menu's opening: the SDK's own test helpers, which a module's tests use too.
export { hoverTooltip, openMenu, GearMenu, gear, loadingLines, setupLine, linePress, openSetupLine } from './module/testing.js'

/**
 * Make the test's screen a phone's until the returned undo is called. jsdom has no `matchMedia`, so
 * the dashboard reads a wide screen there; this answers the one question it asks of it, whether the
 * screen is narrower than a width. The undo tells whoever watches the screen that it grew wide.
 */
export function phoneScreen(): () => void {
  const had = window.matchMedia
  const listeners = new Set<() => void>()
  window.matchMedia = ((media: string) => ({
    matches: media.includes('width <'),
    media,
    addEventListener: (_: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
  })) as unknown as typeof window.matchMedia
  // The undo is the screen growing wide: whoever watches it is told.
  return () => {
    window.matchMedia = had
    for (const listener of [...listeners]) listener()
  }
}

/**
 * A stand-in for the module that draws markdown (`ui-renderer-markdown`'s `ui.render`), the
 * computer's, on every page: the text as it was given, in an element that says how it was asked to
 * be set (`data-markdown-look`). How markdown looks is that module's, tested with it.
 */
export const MARKDOWN_RENDER: Mounted<UiRender> = {
  kind: 'markdown',
  Render: ({ text, look = 'chat', images, typed }: UiMarkdownProps) => (
    <span data-markdown-look={look} data-typed={typed ? '' : undefined} data-images={images !== undefined ? JSON.stringify(images) : undefined}>
      {text}
    </span>
  ),
  package: '@openagt/ui-renderer-markdown',
  projects: [],
  computer: true,
}
