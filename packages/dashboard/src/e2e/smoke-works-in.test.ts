import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'
import { needsChrome, smoke } from './smoke.js'

// Where a session works (#2963), in a real browser (smoke.ts): a session started as the launcher
// stands edits the project's own folder, and its page says what is uncommitted there until it is
// committed; one on a branch of its own is a press away: "When it finishes" at Commit.

const { demo, flow, start, runIn } = smoke()

test("a session started with nothing picked works in the project's folder, says what it left there, and nothing once it is committed; a second one is told of the first and gets its own branch at a press, Commit", needsChrome, async () => {
  const cwd = demo().project.cwd
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, encoding: 'utf8' })
  await flow('works-in', async page => {
    await page.getByRole('button', { name: /^Session setup/ }).click()
    // Waited for: the launcher stands so once it has read what a session starts with.
    await page.getByRole('radiogroup', { name: 'When it finishes' }).getByRole('radio', { name: 'Project’s folder', checked: true }).waitFor()
    await page.keyboard.press('Escape')
    await start(page, 'edit the readme')
    await runIn('edit the readme', ['done'])
    assert.equal(git('status', '--porcelain'), ' M README.md\n')
    const label = page.locator('[data-next-step-label] button')
    await label.waitFor()
    await label.hover()
    await page.getByRole('group', { name: 'Next step' }).getByText("1 file changed in the project's folder.").waitFor()
    git('commit', '-qam', 'the readme')
    await page.reload()
    await page.getByText('Added a line to README.md.').first().waitFor()
    await page.waitForTimeout(1000)
    assert.equal(await label.count(), 0, 'nothing is left to do')

    // One at work in the folder, the launcher says so.
    await page.goto(`${demo().url}/${demo().project.id}/new`)
    await start(page, 'hold in the folder')
    await runIn('hold in the folder', ['running'])
    await page.goto(`${demo().url}/${demo().project.id}/new`)
    await page.getByText('Another session is working in the project’s folder.').waitFor()
    await page.getByRole('button', { name: 'Commit on its own branch' }).click()
    await page.getByText('Another session is working in the project’s folder.').waitFor({ state: 'detached' })
    await start(page, 'commit on a branch')
    const own = await runIn('commit on a branch', ['done'])
    assert.match(own.name ?? '', /^agent-/)
    assert.equal(git('status', '--porcelain'), '', 'the folder is as it was')
  })
})
