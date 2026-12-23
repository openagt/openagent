import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { worktreePath } from '@openagt/git-branches'
import { needsChrome, smoke } from './smoke.js'

// The card of a session's next step, on its message box, laid out in a real browser (smoke.ts): it
// opens with the pointer on its label under the box, lies on the box, and what it says of the
// session's work stays readable however narrow the box is.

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
    await demo().call('patchPreferences', { publish: 'commit' })
    await page.reload()
    await start(page, 'commit the cart page')
    const run = await runIn('commit the cart page', ['done'])
    // A run left more than it committed: work on its branch, and files changed after that, named by long paths.
    const checkout = worktreePath(demo().project.cwd, run.id)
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
