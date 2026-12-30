import { afterEach, expect, test } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { workAroundPageTranslation } from './page-translation.js'

/** What Chrome's translator does: each text is replaced by its translation in a `<font>`. */
function translate(root: Element) {
  const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const found: Text[] = []
  while (texts.nextNode()) found.push(texts.currentNode as Text)
  for (const text of found) {
    const font = document.createElement('font')
    font.textContent = `[${text.data}]`
    text.replaceWith(font)
  }
}

function Status({ working }: { working: boolean }) {
  return (
    <div>
      {working ? 'Working' : <i>Done</i>}
      {'for 2s'}
    </div>
  )
}

let undo: (() => void) | undefined
afterEach(() => {
  undo?.()
  undo = undefined
  cleanup()
})

test('a page the browser translated goes on changing, where React alone would take it down', () => {
  const alone = render(<Status working />)
  translate(alone.container)
  expect(() => alone.rerender(<Status working={false} />)).toThrow()
  document.body.replaceChildren()

  undo = workAroundPageTranslation()
  const { container, rerender } = render(<Status working />)
  translate(container)
  // "Working" is removed, and the icon goes before "for 2s": neither text is where React put it.
  rerender(<Status working={false} />)
  expect(container.querySelector('i')?.textContent).toBe('Done')
  rerender(<Status working />)
  expect(container.querySelector('i')).toBeNull()
})
