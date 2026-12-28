import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { bodyOf, browserOf, reporterLine, seenLine } from './body.js'

const seen = { page: '/shop/tickets', browser: 'Chrome 143 on macOS', window: '1280×800', version: '0.1.14' }

test('a report ends with where it was seen: the page, the version, the browser and the window', () => {
  assert.equal(seenLine(seen), 'Page `/shop/tickets` · OpenAgent 0.1.14 · Chrome 143 on macOS · 1280×800')
  assert.equal(bodyOf({ text: '  The Designs tab is empty.\n', seen }), 'The Designs tab is empty.\n\n<sub>Page `/shop/tickets` · OpenAgent 0.1.14 · Chrome 143 on macOS · 1280×800</sub>\n')
  assert.equal(bodyOf({ text: '', seen }), '<sub>Page `/shop/tickets` · OpenAgent 0.1.14 · Chrome 143 on macOS · 1280×800</sub>\n', 'a report with a title alone')
})

test('posted as an account that is not theirs, a report opens with who reported it', () => {
  assert.equal(reporterLine({ name: 'Suleiman Shahbari', login: 'suleimansh' }), "_Reported by Suleiman Shahbari (@suleimansh), from OpenAgent's dashboard._")
  assert.equal(reporterLine({ login: 'suleimansh' }), "_Reported by @suleimansh, from OpenAgent's dashboard._")
  assert.equal(reporterLine({ name: 'Suleiman' }), "_Reported by Suleiman, from OpenAgent's dashboard._")
  assert.equal(reporterLine({}), undefined)
  assert.equal(reporterLine({ name: 'Bob (@rom)' }), "_Reported by Bob (rom), from OpenAgent's dashboard._", 'a name holds no username')
  assert.ok(bodyOf({ text: 'It is empty.', seen, reporter: { login: 'suleimansh' } }).startsWith("_Reported by @suleimansh, from OpenAgent's dashboard._\n\nIt is empty.\n\n<sub>"))
})

test('what the page sends stays one line of the body, in its own words', () => {
  assert.equal(seenLine({ ...seen, page: '/shop`\n\n# A heading', browser: 'x'.repeat(200) }), `Page \`/shop # A heading\` · OpenAgent 0.1.14 · ${'x'.repeat(80)} · 1280×800`)
})

test('a browser is named in a few words from its user agent', () => {
  assert.equal(browserOf('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36'), 'Chrome 143 on macOS')
  assert.equal(browserOf('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0'), 'Edge 143 on Windows')
  assert.equal(browserOf('Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0'), 'Firefox 146 on Linux')
  assert.equal(browserOf('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Safari/605.1.15'), 'Safari 19 on macOS')
  assert.equal(browserOf('Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Mobile/15E148 Safari/604.1'), 'Safari 19 on iOS')
  assert.equal(browserOf('something else'), 'A browser')
})
