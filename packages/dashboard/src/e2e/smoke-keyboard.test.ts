import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { Locator, Page, Route } from 'playwright-core'
import { needsChrome, smoke, pickFinish } from './smoke.js'

// Where the keyboard is, in a real browser (smoke.ts): jsdom keeps the focus on a disabled button,
// so only a browser shows it dropped to the page.

const { demo, flow, start, runIn } = smoke()

/** The calls to one of the daemon's RPCs, each held unanswered until `answer`. */
function hold(page: Page, name: string) {
  const held: Route[] = []
  const ready = page.route(url => url.pathname === `/_rpc/${name}`, route => void held.push(route))
  return {
    ready,
    count: () => held.length,
    /** Answer every held call as a refusal, so nothing is changed. */
    answer: () => Promise.all(held.splice(0).map(route => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'held by the story' }) }))),
  }
}

/** What has the keyboard: its name as a person hears it. */
const focused = (page: Page): Promise<string> =>
  page.evaluate("(at => !at || at === document.body ? 'body' : (at.getAttribute('aria-label') ?? at.textContent ?? at.tagName).trim())(document.activeElement)")

/** Press `press`, then while its call waits: the press keeps the keyboard, and a second press by key sends nothing more. */
async function waits(page: Page, call: ReturnType<typeof hold>, press: () => Promise<void>, name: RegExp) {
  await call.ready
  await press()
  // Past the frame in which Chrome takes the focus off a button that turned disabled.
  await page.waitForTimeout(300)
  assert.match(await focused(page), name, 'the waiting press keeps the keyboard')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(300)
  assert.equal(call.count(), 1, 'a second press sends no second call')
  await call.answer()
}

test('Remove in "Remove project" keeps the keyboard while it waits and takes no second press', needsChrome, async () => {
  await flow('waiting-remove', async page => {
    const remove = hold(page, '%40openagt%2Fprojects-ui/removeProject')
    await page.getByRole('button', { name: "shop: the project's menu" }).click()
    await page.getByRole('menuitem', { name: 'Remove project…' }).click()
    await waits(page, remove, () => page.getByRole('alertdialog').getByRole('button', { name: 'Remove', exact: true }).click(), /^Removing…$/)
  })
})

test("Save of a new profile's name keeps the keyboard while it waits and takes no second press", needsChrome, async () => {
  await flow('waiting-save', async page => {
    const save = hold(page, `${encodeURIComponent('@openagt/profiles')}/saveProfile`)
    await page.goto(`${new URL(page.url()).origin}/settings/agent-profiles`)
    await page.getByRole('button', { name: 'New agent profile' }).click()
    const made = page.getByRole('region', { name: 'New agent profile' })
    await made.getByRole('textbox', { name: 'Name' }).fill('Reviewer')
    await waits(page, save, () => made.getByRole('button', { name: 'Save' }).click(), /Saving…/)
  })
})

test('Add in "Add project" keeps the keyboard while it waits and takes no second press', needsChrome, async () => {
  await flow('waiting-add', async page => {
    // The address picked is added as the panel opens: that add is refused, so the form with Add stands.
    const add = hold(page, '%40openagt%2Fprojects-ui/addFromAddress')
    let adds = 0
    await page.route(url => url.pathname === '/_rpc/%40openagt%2Fprojects-ui/addFromAddress', route =>
      ++adds === 1 ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'not cloned yet' }) }) : route.fallback(),
    )
    await openBoxMenu(page)
    await page.getByLabel('Search projects and repos').fill('github.com/demo/elsewhere')
    await page.getByRole('option', { name: /github\.com\/demo\/elsewhere/ }).click()
    const form = page.getByRole('dialog', { name: 'Add project' })
    await form.getByText('not cloned yet').waitFor()
    await waits(page, add, () => form.getByRole('button', { name: 'Add', exact: true }).click(), /^Cloning…$/)
  }, { callsEach: true })
})

test('Escape in a question over a working run closes the question and stops nothing', needsChrome, async () => {
  await flow('escape-question', async page => {
    // github's offer of a repository for the project, as its server part would answer it.
    await page.route(`**/_rpc/${encodeURIComponent('@openagt/github')}/repositoryOffer`, route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ret: { ok: true, output: { repository: 'demo/shop' } } }) }))
    let stops = 0
    await page.route('**/_rpc/*/stop', route => (stops++, route.fallback()))
    await start(page, 'hold the escape')
    await runIn('hold the escape', ['running'])
    await page.getByRole('button', { name: 'Stop agent' }).waitFor()
    await page.getByRole('button', { name: "shop: the project's menu" }).click()
    await page.getByRole('menuitem', { name: 'Create a repository on GitHub…' }).click()
    const question = page.getByRole('alertdialog', { name: 'Create a private repository on GitHub?' })
    await question.waitFor()
    // The menu that opened it gone, as it is by the time a person has read the question. Found by its
    // item: the session's gear menu stays mounted, shut, for what its lines say.
    await page.locator('[role="menu"]', { hasText: 'Create a repository on GitHub' }).waitFor({ state: 'detached' })
    await page.keyboard.press('Escape')
    await question.waitFor({ state: 'detached' })
    await page.waitForTimeout(500)
    assert.equal(stops, 0, 'no stop was sent')
    await runIn('hold the escape', ['running'])
  }, { callsEach: true })
})

test("a git account forgotten from its row in Settings › Accounts leaves the keyboard in Settings", needsChrome, async () => {
  await flow('forget-account', async page => {
    let forgotten = false
    const account = (login: string) => ({ login, runs: login === 'alice', ok: true, avatar: '' })
    // github's own calls (`@openagt/github`), as its server part would answer them.
    const answer = (output: unknown) => ({ contentType: 'application/json', body: JSON.stringify({ ret: { ok: true, output } }) })
    await page.route(`**/_rpc/${encodeURIComponent('@openagt/github')}/accounts`, route =>
      route.fulfill(answer({ host: 'github.com', name: 'GitHub', requestWord: 'pull request', logo: '<svg/>', tool: 'gh', installed: true, install: 'gh', accounts: forgotten ? [account('alice')] : [account('alice'), account('bob')], projects: ['shop'] })),
    )
    await page.route(`**/_rpc/${encodeURIComponent('@openagt/github')}/forget`, route => ((forgotten = true), route.fulfill(answer({ ok: true }))))
    await page.reload()
    await page.goto(`${new URL(page.url()).origin}/settings/accounts`)
    await page.getByRole('button', { name: 'More for @bob' }).click()
    await page.getByRole('menuitem', { name: 'Remove' }).click()
    await page.getByRole('group', { name: 'Remove @bob' }).getByRole('button', { name: 'Remove' }).click()
    await page.getByRole('listitem', { name: '@bob' }).waitFor({ state: 'detached' })
    // The keyboard stays in Settings, the page's main part: never the page's body, where Tab would
    // start over at the window's top. Back in its host's section is a later step.
    const inSettings = `!!document.activeElement?.closest('main')`
    await page.waitForFunction(inSettings, undefined, { timeout: 10_000 }).catch(() => {})
    assert.ok(await page.evaluate(inSettings), `the keyboard is in Settings, not on ${await focused(page)}`)
  }, { callsEach: true })
})

/** The one button under the message box, which opens its menu. */
const boxMenuButton = (page: Page) => page.getByRole('button', { name: /^Session setup/ })

/** Open the box's menu by its button. */
async function openBoxMenu(page: Page) {
  await boxMenuButton(page).click()
  await page.getByRole('dialog', { name: 'Session setup' }).waitFor()
}

/** With the keyboard on the picker `name`'s button and its popup shut, "bl" typed: the picker opens searching for it, and nothing else changes. */
async function typedOnPicker(page: Page, name: string, search: string, unchanged: (button: Locator) => Promise<unknown>) {
  const button = page.getByRole('combobox', { name, exact: true })
  const before = await unchanged(button)
  await button.focus()
  await page.keyboard.type('bl')
  // By its role: the box's menu keeps its own search mounted, hidden, while it is shut.
  const field = page.getByRole('combobox', { name: search })
  await field.waitFor()
  await page.waitForTimeout(300)
  assert.equal(await field.inputValue(), 'bl', 'the search holds what was typed')
  assert.equal(await page.getByRole('dialog', { name: 'Add project' }).count(), 0, 'no dialog opened')
  assert.deepEqual(await unchanged(button), before, 'nothing was picked')
  await page.keyboard.press('Escape')
}

test("the rail's Add a project opens its dialog with the keyboard in its search; Escape closes it and gives the keyboard back", needsChrome, async () => {
  await flow('rail-add-keyboard', async page => {
    const add = page.getByRole('button', { name: 'Add a project' })
    await add.focus()
    await page.keyboard.press('Enter')
    const search = page.getByRole('dialog', { name: 'Add a project' }).getByRole('combobox', { name: 'Search repos' })
    await page.waitForFunction(`document.activeElement?.getAttribute('aria-label') === 'Search repos'`)
    await page.keyboard.type('bl')
    assert.equal(await search.inputValue(), 'bl', 'the search holds what was typed')
    await page.keyboard.press('Escape')
    await page.getByRole('dialog', { name: 'Add a project' }).waitFor({ state: 'detached' })
    await page.waitForFunction(`document.activeElement?.getAttribute('aria-label') === 'Add a project'`)
  })
})

/** The box's menu opened by Enter on its button: it holds the keyboard itself, not its search (#2983), and Tab takes it there. */
async function boxMenuSearchByKeyboard(page: Page) {
  const button = boxMenuButton(page)
  // Once the page has settled: the box takes the caret as it opens, and the button says the model it read.
  await page.waitForFunction(`document.activeElement?.closest('[contenteditable]') != null`)
  await button.filter({ hasText: 'Opus 5.5 Medium' }).waitFor()
  await button.focus()
  await page.keyboard.press('Enter')
  await page.getByLabel('Search projects and repos').waitFor()
  await page.waitForFunction(`document.activeElement?.getAttribute('aria-label') === 'Session setup'`)
  await page.keyboard.press('Tab')
  await page.waitForFunction(`document.activeElement?.getAttribute('aria-label') === 'Search projects and repos'`)
}

test("the box's menu opens from the keyboard holding the keyboard itself, Tab reaches its search, and Escape gives the caret back to the box", needsChrome, async () => {
  await flow('box-menu-keyboard', async page => {
    await boxMenuSearchByKeyboard(page)
    const search = page.getByLabel('Search projects and repos')
    await page.keyboard.type('bl')
    assert.equal(await search.inputValue(), 'bl', 'the search holds what was typed')
    await page.keyboard.press('Escape')
    await page.waitForFunction(`document.activeElement?.closest('[contenteditable]') != null`)
    assert.equal(await boxMenuButton(page).getAttribute('aria-expanded'), 'false', 'the menu is shut')
  })
})

test("a letter typed on the launcher's branch picker starts its search and picks nothing", needsChrome, async () => {
  await flow('typed-branch-picker', async page => {
    // The demo's project has no origin, so git-branches offers no branch to start from: here it says it has one.
    const answer = (output: unknown) => ({ contentType: 'application/json', body: JSON.stringify({ ret: { ok: true, output } }) })
    await page.route('**/_rpc/%40openagt%2Fgit-branches-ui/startPlaces', route => route.fulfill(answer({ main: 'main', local: 'main' })))
    await page.route('**/_rpc/%40openagt%2Fgit-branches-ui/startBranches', route => route.fulfill(answer({ branches: ['black', 'blue'] })))
    // Only a session on a branch of its own starts from one: Commit takes one.
    await pickFinish(page, 'Commit')
    await openBoxMenu(page)
    await page.getByLabel('The agent starts from', { exact: true }).waitFor()
    await typedOnPicker(page, 'The agent starts from', 'Search branches', button => button.textContent())
  }, { callsEach: true })
})

test("a letter typed on a no-project session's Repos starts its search and ticks nothing", needsChrome, async () => {
  await flow('typed-repos-context', async page => {
    await openBoxMenu(page)
    await page.getByRole('option', { name: /^Any projects/ }).click()
    await boxMenuButton(page).filter({ hasText: 'Any projects' }).waitFor()
    await openBoxMenu(page)
    await typedOnPicker(page, 'Repos', 'Search repos', button => button.textContent())
  })
})

/**
 * A stand-in for the browser extension Vimium, put in the page before its scripts (#2804): an Esc in a
 * text field leaves the field and never reaches the page, as Vimium leaves its insert mode.
 */
const VIMIUM = `addEventListener('keydown', event => {
  const at = document.activeElement
  if (event.key !== 'Escape' || !at || !(at.isContentEditable || at.matches('input, textarea'))) return
  at.blur()
  event.preventDefault()
  event.stopImmediatePropagation()
}, true)`

test("with Vimium, one Esc in the rail's Add a project closes it and gives the keyboard back", needsChrome, async () => {
  await flow('vimium-add-project', async page => {
    await page.addInitScript(VIMIUM)
    await page.reload()
    const add = page.getByRole('button', { name: 'Add a project' })
    await add.focus()
    await page.keyboard.press('Enter')
    await page.waitForFunction(`document.activeElement?.getAttribute('aria-label') === 'Search repos'`)
    await page.keyboard.type('bl')
    await page.keyboard.press('Escape')
    await page.getByRole('dialog', { name: 'Add a project' }).waitFor({ state: 'detached' })
    await page.waitForFunction(`document.activeElement?.getAttribute('aria-label') === 'Add a project'`)
  })
})

test("with Vimium, one Esc in the box's menu search shuts it and gives the caret back to the box", needsChrome, async () => {
  await flow('vimium-box-menu', async page => {
    await page.addInitScript(VIMIUM)
    await page.reload()
    await boxMenuSearchByKeyboard(page)
    await page.keyboard.type('bl')
    await page.keyboard.press('Escape')
    await page.waitForFunction(`document.activeElement?.closest('[contenteditable]') != null`)
    assert.equal(await boxMenuButton(page).getAttribute('aria-expanded'), 'false', 'the menu is shut')
  })
})

test('with Vimium, one Esc in the message box shuts Session setup opened by a click beside it, and the box gets the caret back (#2983)', needsChrome, async () => {
  await flow('vimium-box-menu-by-click', async page => {
    await page.addInitScript(VIMIUM)
    await page.reload()
    const button = boxMenuButton(page)
    const setup = page.getByRole('dialog', { name: 'Session setup' })
    await page.waitForFunction(`document.activeElement?.closest('[contenteditable]') != null`)
    await button.filter({ hasText: 'Opus 5.5 Medium' }).waitFor()
    await button.click()
    await setup.waitFor()
    await page.waitForTimeout(300)
    await page.waitForFunction(`document.activeElement?.closest('[contenteditable]') != null`)
    await page.keyboard.press('Escape')
    await setup.waitFor({ state: 'hidden' })
    await page.waitForFunction(`document.activeElement?.closest('[contenteditable]') != null`)
  })
})

test('with Vimium, an Esc in the message box only leaves it, as Vimium does: no Esc reaches the page', needsChrome, async () => {
  await flow('vimium-message-box', async page => {
    await page.addInitScript(VIMIUM)
    await page.reload()
    await page.waitForFunction(`document.activeElement?.closest('[contenteditable]') != null`)
    await page.evaluate(`window.escapes = 0; addEventListener('keydown', event => event.key === 'Escape' && window.escapes++, true)`)
    await page.keyboard.press('Escape')
    await page.waitForTimeout(300)
    assert.equal(await page.evaluate('window.escapes'), 0, 'no Esc pressed again outside a popup')
    await page.evaluate('window.lostFocus = []')
  })
})
