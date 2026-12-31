import { afterEach, expect, test, vi } from 'vitest'
import { workAroundPlainHttpClipboard } from './plain-http-clipboard.js'

/** What the browser's older way to copy took, while it says it copied. */
let copied: (string | undefined)[] = []
let copies = true

let undo: (() => void) | undefined
afterEach(() => {
  undo?.()
  undo = undefined
  document.body.replaceChildren()
  Reflect.deleteProperty(document, 'execCommand')
  Reflect.deleteProperty(navigator, 'clipboard')
})

function plainHttp(): void {
  copied = []
  copies = true
  Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true })
  Object.defineProperty(document, 'execCommand', {
    configurable: true,
    value: (command: string) => {
      const field = document.activeElement as HTMLTextAreaElement
      if (command === 'copy') copied.push(field.value.slice(field.selectionStart, field.selectionEnd))
      return copies
    },
  })
}

test('over plain http, where the browser gives the page no clipboard, a press that copies does; what had the keyboard has it again', async () => {
  plainHttp()
  undo = workAroundPlainHttpClipboard()
  const button = document.body.appendChild(document.createElement('button'))
  button.focus()
  await navigator.clipboard.writeText('claude --resume 1\nand more')
  expect(copied).toEqual(['claude --resume 1\nand more'])
  expect(document.activeElement).toBe(button)
  expect(document.querySelector('textarea')).toBeNull()
  // One the browser refuses is not said to be copied.
  copies = false
  await expect(navigator.clipboard.writeText('x')).rejects.toThrow('The browser did not copy it')
  expect(document.querySelector('textarea')).toBeNull()
})

test("a browser that gives the page its clipboard keeps its own", () => {
  const own = { writeText: vi.fn() }
  Object.defineProperty(navigator, 'clipboard', { value: own, configurable: true })
  undo = workAroundPlainHttpClipboard()
  expect(navigator.clipboard).toBe(own)
})
