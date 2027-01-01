import { render } from '@testing-library/react'
import { expect, test } from 'vitest'
import { CodeWords } from './Logins.js'

const drawn = (text: string): string => {
  const { container } = render(<p><CodeWords text={text} /></p>)
  return container.querySelector('p')!.innerHTML.replace(/ (class|target|rel)="[^"]*"/g, '')
}

test("an error's words in backticks are drawn as code, without the backticks, and its addresses are links", () => {
  expect(drawn('`claude` is logged out: run `claude auth login`, or see https://example.com/help.')).toBe('<code>claude</code> is logged out: run <code>claude auth login</code>, or see <a href="https://example.com/help">https://example.com/help</a>.')
  expect(drawn('Nothing to set here')).toBe('Nothing to set here')
})

test('a backtick with no other on its line stays as written', () => {
  expect(drawn('the ` key')).toBe('the ` key')
  expect(drawn('one `\ntwo `')).toBe('one `\ntwo `')
})
