import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { mkdir, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import type { Page } from 'playwright-core'
import { needsChrome, smoke } from './smoke.js'

// Several questions asked at once (#3223), in a real browser (smoke.ts): one card, taller than the page.

const { demo, flow, runIn } = smoke()

const PROMPT = `hold then ask some questions. ${'The shop sells tea, and its pages are long. '.repeat(40)}`.trim()

/** Where the card's top is in the chat's view, and whether the chat is at its end. */
const placed = (page: Page) =>
  page.evaluate(`(() => {
    const view = document.querySelector('[aria-label="Agent output"]')
    const card = document.querySelector('section[aria-label="Which way?"]')
    return { top: card.getBoundingClientRect().top - view.getBoundingClientRect().top, atEnd: view.scrollHeight - view.scrollTop - view.clientHeight < 8 }
  })()`) as Promise<{ top: number; atEnd: boolean }>

test('questions that arrive as the chat is watched show from the first, stay in place as they are answered, and a link in one opens', needsChrome, async () => {
  await flow('questions', async page => {
    // A long message first, so the questions come in under more than a page's top.
    await page.getByLabel('Prompt').click()
    await page.keyboard.insertText(PROMPT)
    await page.getByRole('button', { name: 'Start agent' }).click()
    const { id } = await runIn(PROMPT, ['running'])
    await page.getByRole('textbox', { name: 'Message', exact: true }).waitFor()
    const checkouts = join(demo().project.cwd, '.branches')
    for (const name of (await readdir(checkouts)).filter(name => name.includes(id))) {
      await mkdir(join(checkouts, name, '.openagent'), { recursive: true })
      await writeFile(join(checkouts, name, '.openagent', 'go'), '')
    }
    const card = page.getByRole('region', { name: 'Which way?' })
    await card.waitFor()
    await runIn(PROMPT, ['waiting'])
    assert.equal(await card.getByRole('heading').count(), 4)
    // The chat glides there.
    await page.waitForTimeout(1000)
    const arrived = await placed(page)
    assert.ok(arrived.top >= 0 && arrived.top < 100, `the first question is at the view's top (at ${arrived.top})`)

    await card.getByRole('radio', { name: 'Right' }).click()
    assert.deepEqual(await placed(page), arrived, 'a pick moves nothing')
    const [opened] = await Promise.all([page.waitForEvent('popup'), card.getByRole('link', { name: 'https://example.com/email-link' }).click()])
    await opened.close()
    await card.getByText('Works without email').click()
    await card.getByRole('link', { name: 'https://example.com/email-link' }).click({ modifiers: ['ControlOrMeta'] })
    assert.equal(await card.getByRole('radio', { name: 'Password' }).getAttribute('aria-checked'), 'true', 'a link picks nothing')
    await card.getByRole('checkbox', { name: 'Orders' }).click()
    assert.equal((await placed(page)).atEnd, false, 'the chat stays where the person is')

    // The last is left alone: it goes as unanswered.
    await card.getByText('Not answered: 4').waitFor()
    await card.getByRole('button', { name: 'Submit' }).click()
    const answer = page.getByRole('group', { name: 'Your answer' })
    await answer.waitFor()
    // The same card, to read only: the picks marked, none in the one left alone.
    assert.deepEqual(await answer.locator('[aria-checked="true"]').evaluateAll(marks => marks.map(mark => (mark as unknown as { closest(at: string): { innerText: string } }).closest('label').innerText.split('\n')[0])), ['Right', 'Password', 'Orders'])
    assert.equal(await answer.getByRole('button').count(), 0)
    await page.getByText(/^done: /).waitFor()
  })
})
