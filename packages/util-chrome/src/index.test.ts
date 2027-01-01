import '../../../scripts/only-by-test-node.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { delimiter, join } from 'node:path'
import { resolveChromePath } from './index.js'

/** A computer that has exactly these files. */
const having =
  (...files: string[]) =>
  (path: string): boolean =>
    files.includes(path)

test('CHROME_PATH wins over every other Chrome, while its file is there', () => {
  const env = { CHROME_PATH: '/home/me/chrome', PATH: '/usr/bin' }
  assert.equal(resolveChromePath(env, 'linux', having('/home/me/chrome', '/usr/bin/google-chrome')), '/home/me/chrome')
  assert.equal(resolveChromePath(env, 'linux', having('/usr/bin/google-chrome')), '/usr/bin/google-chrome')
})

test("where Chrome usually is on the platform, before PATH, the first there winning", () => {
  const env = { PATH: '/opt/bin' }
  assert.equal(resolveChromePath(env, 'linux', having('/usr/bin/chromium', '/usr/bin/google-chrome', '/opt/bin/google-chrome')), '/usr/bin/google-chrome')
  assert.equal(resolveChromePath(env, 'darwin', having('/Applications/Chromium.app/Contents/MacOS/Chromium')), '/Applications/Chromium.app/Contents/MacOS/Chromium')
})

test('a Chrome command on PATH, with .exe on Windows', () => {
  assert.equal(resolveChromePath({ PATH: ['/a', '/b'].join(delimiter) }, 'linux', having(join('/b', 'chromium'))), join('/b', 'chromium'))
  assert.equal(resolveChromePath({ PATH: '/w' }, 'win32', having(join('/w', 'google-chrome.exe'))), join('/w', 'google-chrome.exe'))
})

test('no Chrome on the computer: none', () => {
  assert.equal(resolveChromePath({ PATH: '/usr/bin' }, 'linux', having()), undefined)
  assert.equal(resolveChromePath({}, 'plan9', having('/usr/bin/google-chrome')), undefined)
})
