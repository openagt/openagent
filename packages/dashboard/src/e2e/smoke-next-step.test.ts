import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { writeSession } from '@openagt/sessions'
import { worktreePath } from '@openagt/sessions/folder'
import type { Page } from 'playwright-core'
import type { Demo } from './demo.js'
import { needsChrome, smoke, pickFinish } from './smoke.js'

// The card of a session's next step, on its message box, laid out in a real browser (smoke.ts): it
// opens with the pointer on its label under the box, lies on the box, and what it says of the
// session's work stays readable however narrow the box is. And its labels under the box, however
// many pull requests the session has.

const { demo, flow, start, runIn } = smoke()

/** Where each part of the card is, and whether its repo's name is cut: what the story checks at each width. */
const MEASURE = `(() => {
  const line = document.querySelector('[role=group][aria-label="Next step"]')
  const row = line.querySelector('[data-work-row]')
  const left = row.firstElementChild.children[1].getBoundingClientRect()
  const held = row.firstElementChild.children[1].lastElementChild.getBoundingClientRect()
  // The innermost span that says it: the actions' own span holds its words too.
  const note = [...row.querySelectorAll('span')].filter(span => /left uncommitted/.test(span.textContent)).at(-1)?.getBoundingClientRect()
  const press = row.querySelector('[data-next-step]').closest('[data-slot=button-group]').getBoundingClientRect()
  const card = line.getBoundingClientRect()
  const box = line.parentElement.getBoundingClientRect()
  const name = row.querySelector('[aria-label$="its changes"]')
  return {
    heldInside: held.right <= left.right + 0.5,
    noteAfterHeld: note === undefined || note.width === 0 || note.left >= left.right - 0.5,
    pressAfterNote: note === undefined || press.left >= note.right - 0.5,
    pressInside: press.right <= card.right + 0.5,
    onBox: Math.abs(card.right - box.right) <= 0.5 && Math.abs(card.bottom - box.bottom) <= 0.5 && card.left >= box.left - 0.5,
    nameCut: name.scrollWidth > name.clientWidth,
    noteWidth: note === undefined ? 0 : note.width,
  }
})()`

test("a session's work with files left uncommitted: the repo's name, what its branch holds, the files and the press never drawn over each other; the files give way first", needsChrome, async () => {
  await flow('next-step-layout', async page => {
    // On a branch of its own, Commit picked: what this looks at is its checkout.
    await pickFinish(page, 'Commit')
    await start(page, 'commit the cart page')
    const session = await runIn('commit the cart page', ['done'])
    // A session left more than it committed: work on its branch, and files changed after that, named by long paths.
    const checkout = worktreePath(demo().project.cwd, session.id)
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: checkout })
    const files = ['packages/github/src/module.test.ts', 'packages/github/src/module.ts', 'packages/github/dashboard/handoff.tsx']
    for (const file of files) {
      mkdirSync(dirname(join(checkout, file)), { recursive: true })
      writeFileSync(join(checkout, file), `${Array.from({ length: 30 }, (_, i) => `line ${i}`).join('\n')}\n`)
    }
    // Lines taken out too, so what the branch holds reads "+N −N", as wide as it gets.
    const tracked = execFileSync('git', ['ls-files'], { cwd: checkout, encoding: 'utf8' }).split('\n').filter(Boolean)
    const emptied = tracked.find(file => !files.includes(file) && readFileSync(join(checkout, file), 'utf8').split('\n').length > 4)!
    writeFileSync(join(checkout, emptied), '')
    git('add', '-A')
    git('commit', '-q', '-m', 'the github files')
    for (const file of files) appendFileSync(join(checkout, file), 'more\n')
    await page.reload()
    // Shut until the pointer is on its label, at the right of the row under the box.
    const label = page.locator('[data-next-step-label] button')
    await label.waitFor()
    assert.equal(await page.getByRole('group', { name: 'Next step' }).isVisible(), false, 'the card is shut')
    await label.hover()
    await page.getByRole('group', { name: 'Next step' }).getByText(/left uncommitted/).waitFor()
    await page.getByRole('group', { name: 'Next step' }).getByText('−').first().waitFor()

    const wide = (await page.evaluate(MEASURE)) as Record<string, boolean | number>
    assert.deepEqual({ ...wide, noteWidth: undefined }, { heldInside: true, noteAfterHeld: true, pressAfterNote: true, pressInside: true, onBox: true, nameCut: false, noteWidth: undefined }, 'with room, everything is said whole but the files')
    assert.ok((wide.noteWidth as number) > 0, 'the files are named')
    // Down to a phone's: its box is about 330px wide, and the card as wide as the box.
    for (const width of ['420px', '300px']) {
      await page.evaluate(`document.querySelector('[role=group][aria-label="Next step"]').parentElement.style.maxWidth = '${width}'`)
      const narrow = (await page.evaluate(MEASURE)) as Record<string, boolean | number>
      assert.deepEqual([narrow.heldInside, narrow.noteAfterHeld, narrow.pressAfterNote, narrow.pressInside, narrow.onBox], [true, true, true, true, true], `nothing drawn over anything at ${width}`)
      if (narrow.nameCut) assert.equal(narrow.noteWidth, 0, `at ${width}, the name is cut only once the files are`)
    }
  })
})

const MANY = '2026-07-19T10-00-00-000Z'
const NUMBERS = [3010, 3012, 3018, 3020, 3024, 3025, 3026, 3031, 3032]

/** Record an ended session that opened nine pull requests in the demo's project. */
async function recordManyRequests(to: Demo): Promise<void> {
  const home = process.env.XDG_CONFIG_HOME
  // Where the demo's dashboard keeps its records: its own home's.
  process.env.XDG_CONFIG_HOME = join(to.home, '.config')
  try {
    const requests = NUMBERS.map(number => ({ number, url: `https://github.com/acme/shop/pull/${number}` }))
    const card = {
      id: MANY,
      startedAt: '2026-07-19T10:00:00.000Z',
      endedAt: '2026-07-19T12:00:00.000Z',
      status: 'done',
      intent: 'many requests',
      branch: 'many-requests',
      pr: requests.at(-1),
      caller: { earlierPrs: requests.slice(0, -1) },
    }
    const written = await writeSession(to.project.cwd, card as Parameters<typeof writeSession>[1], [{ kind: 'start', prompt: 'many requests' }, { kind: 'result', text: 'opened them' }, { kind: 'ended', status: 'done' }])
    assert.ok(written.ok, 'the session is recorded')
  } finally {
    if (home === undefined) delete process.env.XDG_CONFIG_HOME
    else process.env.XDG_CONFIG_HOME = home
  }
}

/** The labels under the box: how many lines they take, and which are drawn past the box, over the button at its left, or over each other. */
const labelsUnder = (page: Page) =>
  page.evaluate(`(() => {
    const at = element => element.getBoundingClientRect()
    const over = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5
    const box = at(document.querySelector('[data-slot="message-box"]'))
    const button = at(document.querySelector('button[aria-label^="Session setup"]'))
    const labels = [...document.querySelectorAll('[data-next-step-label] [data-pr-url]')]
    const named = labels.map(label => ({ is: label.textContent, ...at(label).toJSON() }))
    return {
      labels: named.length,
      lines: new Set(named.map(label => Math.round(label.top))).size,
      pastBox: named.filter(label => label.right > box.right + 0.5 || label.left < box.left - 0.5).map(label => label.is),
      overButton: named.filter(label => over(label, button)).map(label => label.is),
      overEachOther: named.filter((label, i) => named.some((other, j) => i !== j && over(label, other))).map(label => label.is),
    }
  })()`) as Promise<{ labels: number; lines: number; pastBox: string[]; overButton: string[]; overEachOther: string[] }>

/** Say how each of the session's pull requests stands, in every answer that names them: the demo has no GitHub to read it from. */
async function withStates(page: Page, open: readonly number[]): Promise<void> {
  const titleOf = (number: number) => `What #${number} changes, in a title too long for the panel`
  const mark = (value: unknown): void => {
    if (typeof value !== 'object' || value === null) return
    const session = value as { pr?: { number: number }; earlierPrs?: { number: number }[] }
    if (Array.isArray(session.earlierPrs)) {
      for (const pr of session.earlierPrs) Object.assign(pr, { state: open.includes(pr.number) ? 'open' : 'merged', title: titleOf(pr.number) })
      if (session.pr) Object.assign(session, { prState: open.includes(session.pr.number) ? 'open' : 'merged', prTitle: titleOf(session.pr.number) })
    }
    Object.values(value).forEach(mark)
  }
  await page.route('**/_rpc/**', async route => {
    const response = await route.fetch().catch(() => undefined)
    if (!response) return route.abort()
    const text = await response.text()
    if (!text.includes('earlierPrs')) return route.fulfill({ response, body: text })
    const body: unknown = JSON.parse(text)
    mark(body)
    await route.fulfill({ response, body: JSON.stringify(body) })
  })
}

/** Which rows of the Changes are seen, top to bottom, and whether one is wider than the panel. */
const changesSeen = (page: Page) =>
  page.evaluate(`(() => {
    const section = document.querySelector('section[aria-label="Changes"]')
    const right = section.getBoundingClientRect().right
    const seen = [...section.querySelectorAll('[data-work-row], button[aria-expanded]')].filter(row => row.offsetParent !== null && !row.parentElement.closest('[data-work-row]'))
    return {
      rows: seen.sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top).map(row => /#[0-9]+|[0-9]+ merged/.exec(row.textContent)[0]),
      past: seen.filter(row => [row, ...row.querySelectorAll('a, button, svg')].some(drawn => drawn.getBoundingClientRect().right > right + 8)).length,
    }
  })()`) as Promise<{ rows: string[]; past: number }>

test("a session's many pull requests: only open ones under the box, on one line, never over its button nor past its edge; its Changes fold the merged ones", needsChrome, async () => {
  await recordManyRequests(demo())
  await flow('many-requests', async page => {
    const open = [3012, 3020, 3024, 3025, 3031]
    await withStates(page, open)
    await page.goto(`${demo().url}/${demo().project.id}/${MANY}`)
    await page.locator('[data-more-prs]').waitFor({ timeout: 15_000 })
    // A desktop's width, then a phone's.
    for (const [width, height] of [[1280, 800], [390, 844]] as const) {
      await page.setViewportSize({ width, height })
      await page.waitForTimeout(300)
      const { lines, ...drawn } = await labelsUnder(page)
      assert.deepEqual(drawn, { labels: 3, pastBox: [], overButton: [], overEachOther: [] }, `at ${width} wide`)
      if (width === 1280) assert.equal(lines, 1, 'on one line')
    }
    await page.setViewportSize({ width: 1280, height: 800 })
    // Put away, the Activity panel comes back by the count of the open ones with no label.
    await page.getByRole('button', { name: 'Activity', exact: true }).click()
    await page.locator('section[aria-label="Changes"]').waitFor({ state: 'hidden' })
    await page.locator('[data-more-prs]').click()
    const merged = NUMBERS.filter(number => !open.includes(number))
    const fold = page.getByRole('button', { name: `${merged.length} merged` })
    await fold.waitFor()
    assert.deepEqual(await changesSeen(page), { rows: [...open.map(number => `#${number}`), `${merged.length} merged`], past: 0 })
    await fold.click()
    assert.deepEqual(await changesSeen(page), { rows: [...open.map(number => `#${number}`), `${merged.length} merged`, ...merged.map(number => `#${number}`)], past: 0 })
  }, { callsEach: true })
})
