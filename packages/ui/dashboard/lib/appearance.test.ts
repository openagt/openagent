import { afterEach, expect, test } from 'vitest'
import { applyAppearance } from './appearance.js'

const root = document.documentElement

afterEach(() => applyAppearance(root, {}))

test('no pick is the page’s own look: no attributes, no font variables', () => {
  applyAppearance(root, {})
  expect(root.dataset.accent).toBeUndefined()
  expect(root.style.getPropertyValue('--font-app')).toBe('')
})

test('the primary colour is an attribute the tokens answer to, and only one of the list', () => {
  applyAppearance(root, { accent: 'blue' })
  expect(root.dataset.accent).toBe('blue')
  applyAppearance(root, {})
  expect(root.dataset.accent).toBeUndefined()
  applyAppearance(root, { accent: 'aqua' as never })
  expect(root.dataset.accent).toBeUndefined()
})

test('a picked font is set by the name of the face it ships as; the file preview can follow the page font', () => {
  applyAppearance(root, { font: 'inter', codeFont: 'jetbrains-mono', documentFont: 'app' })
  expect(root.style.getPropertyValue('--font-app')).toBe("'Inter Variable', ui-sans-serif, system-ui, sans-serif")
  expect(root.style.getPropertyValue('--font-code')).toBe("'JetBrains Mono Variable', ui-monospace, SFMono-Regular, Menlo, monospace")
  expect(root.style.getPropertyValue('--font-document')).toBe('var(--font-app)')
  applyAppearance(root, { codeFont: 'ibm-plex-mono' })
  expect(root.style.getPropertyValue('--font-app')).toBe('')
  expect(root.style.getPropertyValue('--font-code')).toBe("'IBM Plex Mono', ui-monospace, SFMono-Regular, Menlo, monospace")
})
