import { describe, expect, test } from 'vitest'
import { addressIn, splitAtAddresses } from './web-address.js'

describe('a web address in a sentence, as GitHub links one', () => {
  test('the punctuation that ends the sentence stays out of the link', () => {
    expect(splitAtAddresses('pushed to the same pull request: https://github.com/openagt/openagent/pull/2484.')).toEqual(['pushed to the same pull request: ', 'https://github.com/openagt/openagent/pull/2484', '.'])
    for (const end of ['.', ',', ':', ';', '!', '?', '"', "'", '*', '_', '~', '...', '?!', '."']) expect(addressIn(`https://example.com/a${end}`)).toBe('https://example.com/a')
  })

  test('inside the address they stay: a dot, a query, a fragment', () => {
    expect(addressIn('https://example.com/v1.2/file.ts?x=1&y=2#L10')).toBe('https://example.com/v1.2/file.ts?x=1&y=2#L10')
  })

  test("a closing parenthesis the address did not open is the sentence's; one it opened is its own", () => {
    expect(splitAtAddresses('(see https://example.com/a).')).toEqual(['(see ', 'https://example.com/a', ').'])
    expect(addressIn('https://en.wikipedia.org/wiki/Set_(mathematics)')).toBe('https://en.wikipedia.org/wiki/Set_(mathematics)')
    expect(addressIn('https://en.wikipedia.org/wiki/Set_(mathematics)).')).toBe('https://en.wikipedia.org/wiki/Set_(mathematics)')
  })

  test('a curly quote ends it, and so does the punctuation of a script that puts no space after one; an address with letters of such a script keeps its own', () => {
    expect(splitAtAddresses('“https://example.com/a” 见https://example.com/b。然后')).toEqual(['“', 'https://example.com/a', '” 见', 'https://example.com/b', '。然后'])
    expect(addressIn('https://zh.wikipedia.org/wiki/你好，李焕英')).toBe('https://zh.wikipedia.org/wiki/你好，李焕英')
  })

  test('several addresses, and words with none', () => {
    expect(splitAtAddresses('Open http://a.test/x, then https://b.test/y!')).toEqual(['Open ', 'http://a.test/x', ', then ', 'https://b.test/y', '!'])
    expect(splitAtAddresses('no address here.')).toEqual(['no address here.'])
  })
})
