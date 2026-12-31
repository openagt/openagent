/**
 * A web address written in a sentence, as GitHub links one (its autolink rule): it runs to the next
 * space, less what ends the sentence around it. Its last `.`, `,`, `:`, `;`, `!`, `?`, quote, `*`, `_`
 * or `~` stays out of the link, and so does a closing `)` the address did not open: `(see
 * https://example.com/a).` links `https://example.com/a`, and `https://en.wikipedia.org/wiki/Set_(mathematics)`
 * keeps its own. Inside an address they stay: `https://example.com/a.b?c=1` is whole. A curly quote, or a
 * sign of a script that puts no space after one (`https://example.com。次`), ends it too, unless letters of
 * such a script are the address's own by then.
 */

/** What ends a sentence after an address, never the address's own last character. */
const SENTENCE_END = new Set(['.', ',', ':', ';', '!', '?', '"', "'", '*', '_', '~'])

/** The signs no keyboard types into an address: curly quotes, and the punctuation of Chinese, Japanese and Arabic. */
const SENTENCE_SIGN = /[“”‘’«»\u3000-\u303f\uff00-\uffef،؛؟۔]/

/** The address `candidate` begins with, from `https://` to the next space: without the punctuation that ends the sentence around it. */
export function addressIn(candidate: string): string {
  const foreign = candidate.search(/[^!-~]/)
  let end = foreign > 0 && SENTENCE_SIGN.test(candidate[foreign]!) ? foreign : candidate.length
  for (;;) {
    const last = candidate[end - 1]
    if (last === undefined) return ''
    if (SENTENCE_END.has(last)) end--
    else if (last === ')' && count(candidate.slice(0, end), ')') > count(candidate.slice(0, end), '(')) end--
    else return candidate.slice(0, end)
  }
}

/** What could be an address in a text: `http://` or `https://`, up to a space or a character no address has unescaped. */
const CANDIDATE = /https?:\/\/[^\s<>"]+/g

/**
 * A text split at its web addresses: the words between them at even places, each address at the
 * odd one after them, the punctuation that ended its sentence back with the words that follow.
 */
export function splitAtAddresses(text: string): string[] {
  const parts: string[] = []
  let from = 0
  for (const found of text.matchAll(CANDIDATE)) {
    const address = addressIn(found[0])
    if (address === '' || /^https?:\/\/$/.test(address)) continue
    parts.push(text.slice(from, found.index), address)
    from = found.index + address.length
  }
  parts.push(text.slice(from))
  return parts
}

function count(text: string, char: string): number {
  let n = 0
  for (const c of text) if (c === char) n++
  return n
}
