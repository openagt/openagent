import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { join } from 'node:path'
import { writeSession } from '@openagt/sessions'
import { needsChrome, smoke } from './smoke.js'

// The sessions, in a real browser (smoke.ts): started from the launcher, answered, told more, stopped,
// and refused.

const { demo, flow, start, sessions, runIn } = smoke()

test('a session started from the launcher shows its answer as it comes, and ends done', needsChrome, async () => {
  await flow('start', async page => {
    await start(page, 'add a footer')
    await page.getByText(/done: .*add a footer/).waitFor()
    await runIn('add a footer', ['done'])
  })
})

test("a finished session's composer reads its coding account from the saved card", needsChrome, async () => {
  const { home, project, url } = demo()
  const id = '2026-12-03T16-41-27-724Z'
  const before = process.env.XDG_CONFIG_HOME
  process.env.XDG_CONFIG_HOME = join(home, '.config')
  try {
    assert.equal((await writeSession(project.cwd, {
      id, status: 'done', startedAt: '2026-12-03T16:41:27.724Z',
      driver: 'claude-code', model: 'claude-opus-5-5', effort: 'high', account: 'Suleiman',
    }, [])).ok, true)
  } finally {
    if (before === undefined) delete process.env.XDG_CONFIG_HOME
    else process.env.XDG_CONFIG_HOME = before
  }

  await flow('finished-account', async page => {
    await page.route('**/_rpc/**/sessionAccount', route => route.abort())
    await page.goto(`${url}/${project.id}/${id}`)
    await page.getByRole('button', { name: 'Session setup: shop · Opus 5.5 High · Suleiman' }).waitFor()
  }, { callsEach: true })
})

test("a skill of a session's \"Sent prompt\" opens to what its SKILL.md said, kept with the session (#3053)", needsChrome, async () => {
  await flow('skill-file', async page => {
    await start(page, 'add a sitemap')
    await runIn('add a sitemap', ['done'])
    await page.getByRole('button', { name: 'Sent prompt' }).click()
    const skills = page.getByRole('region', { name: 'Skills' })
    await skills.getByRole('button', { name: 'deploy' }).click()
    await skills.getByText('Deploy the shop to its server, when the person asks to ship it.').waitFor()
    await skills.getByRole('button', { name: /^SKILL\.md/ }).click()
    await skills.getByText('Build the shop, then copy the build to its server.').waitFor()
  })
})

test("a session's question is answered on its page, and the session goes on with the answer", needsChrome, async () => {
  await flow('answer', async page => {
    await start(page, 'ask about the footer colour')
    const question = page.getByRole('region', { name: 'Which way?' })
    await question.getByRole('radio', { name: /Right/ }).click()
    await question.getByRole('button', { name: 'Submit' }).click()
    await page.getByText(/The user chose: Right/).waitFor()
    await question.waitFor({ state: 'detached' })
  })
})

test('a message to a session that ended continues it', needsChrome, async () => {
  await flow('message', async page => {
    await start(page, 'add a header')
    await page.getByText(/done: .*add a header/).waitFor()
    await runIn('add a header', ['done'])
    await page.getByRole('textbox', { name: 'Message', exact: true }).click()
    await page.keyboard.type('and make it blue')
    await page.getByRole('button', { name: 'Send' }).click()
    await page.getByText(/done: .*and make it blue/).waitFor()
  })
})

test('a message to a working session is queued for after its turn by its Queue press', needsChrome, async () => {
  await flow('queue', async page => {
    await start(page, 'hold the release')
    await runIn('hold the release', ['running'])
    await page.getByRole('textbox', { name: 'Message', exact: true }).click()
    await page.keyboard.type('then tag it')
    await page.getByRole('button', { name: 'Send now' }).waitFor()
    await page.getByRole('button', { name: 'Queue' }).click()
    await page.getByText('1 message queued').waitFor()
  })
})

test('a working session is stopped from its page', needsChrome, async () => {
  await flow('stop', async page => {
    await start(page, 'hold the release')
    // Pressed once the session is listed as working, as a person who sees it working presses it: a
    // Stop that comes before the session's card names its process is dropped by OpenAgent.
    await runIn('hold the release', ['running'])
    const stop = page.getByRole('button', { name: 'Stop agent' })
    await stop.click()
    await stop.waitFor({ state: 'detached' })
    await runIn('hold the release', ['stopped'])
  })
})

test('a prompt typed the moment the launcher is there after a move from another page starts its session', needsChrome, async () => {
  await flow('start-after-a-move', async page => {
    const box = (await page.getByLabel('Prompt').boundingBox())!
    // A move the page makes itself, as a link or an automation does, not a reload: the browser
    // animates such a move between two documents where both ask for it, and the page coming in
    // takes no click while it plays.
    await page.evaluate('location.assign(location.href)')
    await page.waitForEvent('load')
    // The box is drawn and has the keyboard: a person who sees it there clicks it, then at once types the prompt and presses Enter.
    await page.waitForFunction(`document.activeElement?.getAttribute('aria-label') === 'Prompt'`)
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    await page.keyboard.type('typed at once')
    await page.keyboard.press('Enter')
    await runIn('typed at once', ['done'])
  })
})

test('a start the project refuses says why, and keeps the prompt for another try', needsChrome, async () => {
  await flow('refused', async page => {
    await start(page, 'refuse this one')
    await page.getByText('the project has no such command').waitFor()
    assert.equal(await page.getByLabel('Prompt').innerText(), 'refuse this one')
    assert.equal((await sessions()).find(session => session.ask === 'refuse this one'), undefined, 'no session began')
  })
})

/**
 * Run in the launcher's page: `window.shifts` names what moves behind the jump from then on, and
 * `window.lastShift` is when anything last moved. The jump's own rows are not counted: they move as
 * its list narrows to what is typed, and the rest of a name moves as more of it is found, which
 * Chrome reports only when it draws a frame between two letters. What moved and is gone by the time
 * Chrome says so has no node to tell by, so it is told by where it was: in the jump's box, as each
 * key found it (the box at its full size, whatever its opening has drawn of it so far). Nor is a row's
 * age, which moves in its own place as a minute passes ("now", then "1m").
 */
const SHIFTS_BEHIND_THE_JUMP = `(() => {
  window.shifts = []
  window.lastShift = performance.now()
  let box
  addEventListener('keydown', () => {
    const jump = document.querySelector('[role=dialog][aria-label="Jump to"]')
    if (!jump) return
    const drawn = jump.getBoundingClientRect()
    const left = drawn.x + drawn.width / 2 - jump.offsetWidth / 2
    box = { left, top: drawn.y, right: left + jump.offsetWidth, bottom: drawn.y + jump.offsetHeight }
  }, true)
  const inBox = rect => box !== undefined && rect.left >= box.left && rect.right <= box.right && rect.top >= box.top && rect.bottom <= box.bottom
  new PerformanceObserver(list => {
    for (const shift of list.getEntries()) {
      window.lastShift = performance.now()
      for (const { node, previousRect, currentRect } of shift.sources) {
        const element = node && (node.nodeType === 1 ? node : node.parentElement)
        if (element ? element.closest('[role=dialog][aria-label="Jump to"]') : inBox(previousRect) && inBox(currentRect)) continue
        if (/^(now|\\d+[mhdw])$/.test(element?.textContent ?? '')) continue
        window.shifts.push(element?.getAttribute('aria-label') ?? node?.textContent?.slice(0, 40) ?? 'gone since')
      }
    }
  }).observe({ type: 'layout-shift' })
})()`

test('Ctrl+K, a few letters and Enter land on a session from the launcher, and nothing behind the jump moves', needsChrome, async () => {
  await flow('jump', async page => {
    await start(page, 'ask about the jump colour')
    await page.getByRole('region', { name: 'Which way?' }).waitFor()
    // Back to the launcher as a person goes, by the sidebar: no reload redraws the lists under the jump.
    await page.getByRole('link', { name: 'New agent session' }).click()
    // The sidebar lists the session as waiting on a read of its own, which can come after the session's page
    // has drawn the question: its row coming in moves what is under it.
    await page.getByRole('link', { name: /ask about the jump colour.*Needs answer/ }).waitFor()
    // The launcher at rest, as a person sees it before reaching for the keys: a second with nothing moving.
    await page.evaluate(SHIFTS_BEHIND_THE_JUMP)
    await page.waitForFunction('performance.now() - window.lastShift > 1000')
    await page.evaluate('window.shifts = []')
    await page.getByRole('textbox', { name: 'Prompt' }).click()
    await page.keyboard.press('Control+k')
    await page.getByRole('combobox', { name: 'Jump to' }).waitFor()
    await page.keyboard.type('jum')
    await page.getByRole('option', { name: /ask about the jump colour/ }).waitFor()
    await page.keyboard.press('Enter')
    await page.getByRole('region', { name: 'Which way?' }).waitFor()
    await page.getByRole('combobox', { name: 'Jump to' }).waitFor({ state: 'detached' })
    assert.deepEqual(await page.evaluate('window.shifts'), [])
  })
})
