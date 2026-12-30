import { useState } from 'react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { forgetRemembered, type ModuleCallResult } from '@openagt/ui/module'
import { fakeHost, renderWithHost } from '@openagt/ui/module/testing'
import type { UiAccountProps, UiAccountsAddProps } from '@openagt/sessions/parts'
import { AccountPresses, RenameAccount, SHARING_WARNING } from './AccountPresses.js'
import { AddAccounts } from './AddAccounts.js'
import { ConnectAgent } from './adding.js'

// account-rotation's presses on the coding agent accounts card, each drawn as the card draws it in its place, on a
// host whose server part answers the plugin's calls: `adding`, and a change of the accounts by its words.

afterEach(() => {
  cleanup()
  forgetRemembered()
  localStorage.clear()
})

/** The clipboard, as a press that copies writes to it. */
function stubClipboard() {
  const writeText = vi.fn(() => Promise.resolve())
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  return writeText
}

/** The words of a change of the accounts, with the sign-in's code where it hands one over. */
function changeOf(input: object): [args: string[], code?: string] {
  const { args, code } = input as { args: string[]; code?: string }
  return code !== undefined ? [args, code] : [args]
}

/** A host whose server part answers `adding` by its name, and a change of the accounts by its words (`changeAccounts`). */
function hostFor(answer: (args: string[], input?: string) => Promise<ModuleCallResult>) {
  const change = vi.fn(async (args: string[], code?: string) => answer(args, code))
  const callComputer = vi.fn(async (name: string, input: object) => (name === 'changeAccounts' ? change(...changeOf(input)) : answer([name])))
  return { host: fakeHost('@openagt/account-rotation', { callComputer }), change, callComputer }
}

/** The card's agents, as it tells the Add: Claude Code with the person's own login, Codex with none. */
const LISTS: UiAccountsAddProps['lists'] = [
  { list: 'claude', installed: true, names: ['Ada'] },
  { list: 'codex', installed: true, names: [] },
]

/** The card's heading, standing in for sessions': the Add in its place, and what it says under the card. */
function Heading({ lists, onChanged }: { lists: UiAccountsAddProps['lists']; onChanged: () => void }) {
  const [said, setSaid] = useState<string>()
  return (
    <>
      <AddAccounts lists={lists} onChanged={onChanged} say={setSaid} />
      {said !== undefined && <p role="alert">{said}</p>}
    </>
  )
}

/** The Add on a computer where `adding` answers what the test says, recording what was asked, and when the card was told to read its accounts again. */
function renderAdding(addingNow: () => Record<string, unknown>, more: (args: string[], input: string | undefined) => ModuleCallResult = () => ({ ok: true, output: {} }), lists: UiAccountsAddProps['lists'] = LISTS) {
  const calls: { args: string[]; input: string | undefined }[] = []
  const onChanged = vi.fn()
  const { host } = hostFor(async (args, input) => {
    calls.push({ args, input })
    if (args[0] === 'adding') return { ok: true, output: addingNow() }
    return more(args, input)
  })
  renderWithHost(<Heading lists={lists} onChanged={onChanged} />, host)
  return Object.assign(calls, { onChanged })
}

/** Press "Add" at the card's title and pick the agent the account is for: its dialog opens, named for the account. */
const add = async (agent: 'Claude Code' | 'Codex'): Promise<HTMLElement> => {
  const trigger = await screen.findByRole('button', { name: 'Add an account' })
  await waitFor(() => {
    if (trigger.getAttribute('aria-expanded') !== 'true') fireEvent.click(trigger)
    if (trigger.getAttribute('aria-expanded') !== 'true') throw new Error('the menu did not open')
  })
  fireEvent.click(await screen.findByRole('menuitem', { name: agent === 'Claude Code' ? 'Add a Claude account' : 'Add a Codex account' }))
  return await screen.findByRole('dialog', { name: agent === 'Claude Code' ? 'Add a Claude account' : 'Add a Codex account' })
}

describe('Add, at the card\'s title', () => {
  test('lists the agents whose program is installed; with none, there is no Add', async () => {
    renderAdding(() => ({ claude: {}, codex: {} }), undefined, [LISTS[0]!, { list: 'codex', installed: false, names: [] }])
    const trigger = await screen.findByRole('button', { name: 'Add an account' })
    await waitFor(() => {
      if (trigger.getAttribute('aria-expanded') !== 'true') fireEvent.click(trigger)
      if (trigger.getAttribute('aria-expanded') !== 'true') throw new Error('the menu did not open')
    })
    expect(await screen.findByRole('menuitem', { name: 'Add a Claude account' })).toBeTruthy()
    expect(screen.queryByRole('menuitem', { name: 'Add a Codex account' })).toBeNull()
    cleanup()
    forgetRemembered()
    renderAdding(() => ({ claude: {}, codex: {} }), undefined, LISTS.map(each => ({ ...each, installed: false })))
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(screen.queryByRole('button', { name: 'Add an account' })).toBeNull()
  })

  test('closing the dialog opened from the "Add" menu gives the focus back to "Add"', async () => {
    renderAdding(() => ({ claude: {}, codex: {} }))
    const dialog = await add('Claude Code')
    await waitFor(() => expect(document.activeElement).toBe(within(dialog).getByRole('textbox', { name: 'Whose account' })))
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add an account' })))
  })

  test('adding asks whose account it is, starts the sign-in, follows it, and shows the account once it ended', async () => {
    let now: Record<string, unknown> = { claude: {}, codex: {} }
    const calls = renderAdding(() => now, args => {
      if (args[0] === 'add') now = { claude: { adding: { name: 'Dani' } }, codex: {} }
      return { ok: true, output: {} }
    })
    const dialog = await add('Claude Code')
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Whose account' }), { target: { value: 'Dani' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Log in to Claude' }))
    // The sign-in is followed in the dialog, not in the card behind it.
    expect(await within(dialog).findByText(/Adding Dani's account: say yes/)).toBeTruthy()
    expect(calls.some(call => call.args.join(' ') === 'add claude Dani')).toBe(true)
    expect(calls.onChanged).not.toHaveBeenCalled()
    now = { claude: {}, codex: {} }
    // The account is there: the dialog closes by itself, nothing is given up, and the card reads its accounts again.
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull(), { timeout: 5000 })
    await waitFor(() => expect(calls.onChanged).toHaveBeenCalled())
    expect(calls.some(call => call.args[0] === 'add-cancel')).toBe(false)
  })

  test('once the sign-in ended, the dialog closes without drawing its form again', async () => {
    let now: Record<string, unknown> = { claude: {}, codex: {} }
    renderAdding(() => now, args => {
      if (args[0] === 'add') now = { claude: { adding: { name: 'Dani' } }, codex: {} }
      return { ok: true, output: {} }
    })
    const dialog = await add('Claude Code')
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Whose account' }), { target: { value: 'Dani' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Log in to Claude' }))
    expect(await within(dialog).findByText(/Adding Dani's account: say yes/)).toBeTruthy()
    const drawn: Node[] = []
    const watch = new MutationObserver(records => drawn.push(...records.flatMap(record => [...record.addedNodes])))
    watch.observe(document.body, { childList: true, subtree: true })
    now = { claude: {}, codex: {} }
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull(), { timeout: 5000 })
    watch.disconnect()
    expect(drawn.some(node => node instanceof Element && (node.matches('input[name="account-name"]') || node.querySelector('input[name="account-name"]') !== null))).toBe(false)
  })

  test('the press stays busy from the press until a read shows the sign-in under way', async () => {
    let now: Record<string, unknown> = { claude: {}, codex: {} }
    renderAdding(() => now)
    const dialog = await add('Claude Code')
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Whose account' }), { target: { value: 'Dani' } })
    const press = within(dialog).getByRole('button', { name: 'Log in to Claude' }) as HTMLButtonElement
    fireEvent.click(press)
    // The command answered, and the read after it does not show the sign-in yet.
    await waitFor(() => expect(press.disabled).toBe(true))
    await new Promise(resolve => setTimeout(resolve, 100))
    expect(press.disabled).toBe(true)
    now = { claude: { adding: { name: 'Dani' } }, codex: {} }
    expect(await within(dialog).findByText(/Adding Dani's account/, undefined, { timeout: 5000 })).toBeTruthy()
  })

  test('a sign-in that does not go through keeps the dialog open with why, and asks again; closed, the card does not say it a second time', async () => {
    let now: Record<string, unknown> = { claude: {}, codex: {} }
    const calls = renderAdding(() => now, args => {
      if (args[0] === 'add') now = { claude: { adding: { name: 'Dani' } }, codex: {} }
      return { ok: true, output: {} }
    })
    const dialog = await add('Claude Code')
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Whose account' }), { target: { value: 'Dani' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Log in to Claude' }))
    expect(await within(dialog).findByText(/Adding Dani's account/)).toBeTruthy()
    now = { claude: { failed: 'Nobody signed in in time.' }, codex: {} }
    expect((await within(dialog).findByRole('alert', undefined, { timeout: 5000 })).textContent).toBe('Nobody signed in in time.')
    expect(within(dialog).getByRole('textbox', { name: 'Whose account' })).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.queryByRole('alert')).toBeNull()
    // Said in the dialog, it is forgotten by the command too: no other card or page says it again.
    await waitFor(() => expect(calls.some(call => call.args.join(' ') === 'add-cancel claude')).toBe(true))
    // Opened again, the old failure is not said: it is a new try.
    expect(within(await add('Claude Code')).queryByRole('alert')).toBeNull()
  }, 15_000)

  test('a sign-in that fails again with the same words gives the press back, saying why', async () => {
    // Each read a new answer, as one over the wire is. Started, the sign-in is under way; it fails before any read sees it, as the last one did.
    renderAdding(() => ({ claude: { failed: 'The sign-in service is not answering.' }, codex: {} }), args => (args[0] === 'add' ? { ok: true, output: { adding: { name: 'Dani' } } } : { ok: true, output: {} }))
    const dialog = await add('Claude Code')
    expect((await within(dialog).findByRole('alert')).textContent).toBe('The sign-in service is not answering.')
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Whose account' }), { target: { value: 'Dani' } })
    const press = within(dialog).getByRole('button', { name: 'Log in to Claude' }) as HTMLButtonElement
    fireEvent.click(press)
    await waitFor(() => expect(press.disabled).toBe(true))
    await waitFor(() => expect(press.disabled).toBe(false), { timeout: 5000 })
    expect(within(dialog).getByRole('alert').textContent).toBe('The sign-in service is not answering.')
  })

  test('a retry stays busy until its own command answers, though a read of the last failure lands meanwhile', async () => {
    let now: Record<string, unknown> = { claude: {}, codex: {} }
    let reads = 0
    let adds = 0
    let answer: ((done: ModuleCallResult) => void) | undefined
    const { host } = hostFor(async (args): Promise<ModuleCallResult> => {
      // Each read a new answer, as one over the wire is.
      if (args[0] === 'adding') {
        reads++
        return { ok: true, output: structuredClone(now) }
      }
      if (args[0] !== 'add') return { ok: true, output: {} }
      if (++adds === 1) {
        now = { claude: { adding: { name: 'Dani' } }, codex: {} }
        return { ok: true, output: now['claude'] }
      }
      // The second try's command is slow to answer.
      return new Promise(resolve => (answer = resolve))
    })
    renderWithHost(<Heading lists={LISTS} onChanged={() => {}} />, host)
    const dialog = await add('Claude Code')
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Whose account' }), { target: { value: 'Dani' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Log in to Claude' }))
    await within(dialog).findByText(/Adding Dani's account/)
    now = { claude: { failed: 'Nobody signed in in time.' }, codex: {} }
    expect((await within(dialog).findByRole('alert', undefined, { timeout: 5000 })).textContent).toBe('Nobody signed in in time.')
    const press = within(dialog).getByRole('button', { name: 'Log in to Claude' }) as HTMLButtonElement
    fireEvent.click(press)
    await waitFor(() => expect(adds).toBe(2))
    expect(press.disabled).toBe(true)
    // The tab is shown again, and reads the last try's failure once more.
    const before = reads
    fireEvent(document, new Event('visibilitychange'))
    await waitFor(() => expect(reads).toBeGreaterThan(before))
    await new Promise(resolve => setTimeout(resolve, 100))
    expect(press.disabled).toBe(true)
    answer?.({ ok: false, error: 'Cancelled.' })
  }, 15_000)

  test("says the command's refusal of a name, and keeps asking", async () => {
    renderAdding(() => ({ claude: {}, codex: {} }), () => ({ ok: false, error: 'There is an account named Dani already.' }))
    await add('Claude Code')
    fireEvent.change(screen.getByRole('textbox', { name: 'Whose account' }), { target: { value: 'Dani' } })
    fireEvent.click(screen.getByRole('button', { name: 'Log in to Claude' }))
    expect(await screen.findByText('There is an account named Dani already.')).toBeTruthy()
    expect(screen.getByRole('textbox', { name: 'Whose account' })).toBeTruthy()
  })

  test('with no browser here, Claude: the page to open in a private window, its link to copy, and the code goes to the command on standard input, never among its arguments', async () => {
    const writeText = stubClipboard()
    const calls = renderAdding(() => ({ claude: { noBrowser: true, adding: { name: 'Dani', url: 'https://claude.example/sign-in', paste: true } }, codex: {} }))
    const link = await screen.findByRole('link', { name: /Open Claude/ })
    expect(link.getAttribute('href')).toBe('https://claude.example/sign-in')
    expect(screen.getByRole('status').textContent).toMatch(/^Open the link in a private window, sign in to Dani's Claude account/)
    fireEvent.click(screen.getByRole('button', { name: 'Copy link for a private window' }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('https://claude.example/sign-in'))
    expect(screen.getByRole('button', { name: 'Copied' })).toBeTruthy()
    fireEvent.change(screen.getByRole('textbox', { name: 'Code from Claude' }), { target: { value: 'the-code' } })
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(calls.find(call => call.args[0] === 'add-code')).toEqual({ args: ['add-code', 'claude'], input: 'the-code' }))
  })

  test('Done says the code is being checked, and a code Claude did not take is said, with the box ready for another', async () => {
    let now: Record<string, unknown> = { claude: { adding: { name: 'Dani', url: 'https://claude.example/sign-in', paste: true, checking: true } }, codex: {} }
    renderAdding(() => now)
    const checking = await screen.findByRole('button', { name: 'Checking…' })
    expect((checking as HTMLButtonElement).disabled).toBe(true)
    cleanup()
    forgetRemembered()
    now = { claude: { adding: { name: 'Dani', url: 'https://claude.example/sign-in', paste: true, refused: true } }, codex: {} }
    renderAdding(() => now)
    expect(await screen.findByText(/Claude didn't take that code/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Done' })).toBeTruthy()
  })

  test("with a browser here, Claude: the page it opened will do, signed in to the account; else the link goes into a private window (#2756)", async () => {
    renderAdding(() => ({ claude: { adding: { name: 'Dani', url: 'https://claude.example/sign-in', paste: true } }, codex: {} }))
    expect(await screen.findByText(/^If the page this computer's browser opened is signed in to Dani's Claude account, press Authorize there\. Else: Open the link in a private window/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Copy link for a private window' })).toBeTruthy()
    expect(screen.getByRole('textbox', { name: 'Code from Claude' })).toBeTruthy()
  })

  test('with no browser here, Codex: the code to type, and where, in a private window', async () => {
    const writeText = stubClipboard()
    renderAdding(() => ({ claude: { adding: { name: 'Dani', url: 'https://auth.example/device', code: 'ABCD-1234' } }, codex: {} }))
    expect(await screen.findByText('ABCD-1234')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'auth.example/device' })).toBeTruthy()
    expect(screen.getByText(/in a private window signed in to Dani's ChatGPT account/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Copy link for a private window' }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('https://auth.example/device'))
  })

  test('with no browser here, signing in is said in its own words', async () => {
    renderAdding(() => ({ claude: { noBrowser: true }, codex: { noBrowser: true } }))
    await add('Codex')
    expect(await screen.findByText(/Gives you a code to type at ChatGPT's page/)).toBeTruthy()
  })

  test('a sign-in found under way opens its dialog; Cancel stops it; why one did not go through while nobody watched is said under the card', async () => {
    const calls = renderAdding(() => ({ claude: { adding: { name: 'Dani' } }, codex: {} }))
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Add a Claude account' })).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(calls.some(call => call.args.join(' ') === 'add-cancel claude')).toBe(true))
    cleanup()
    forgetRemembered()
    localStorage.clear()
    renderAdding(() => ({ claude: { failed: 'Nobody signed in in time.' }, codex: {} }))
    expect((await screen.findByRole('alert')).textContent).toBe('Claude Code: Nobody signed in in time.')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  test('what adding answers is never kept in the browser: it may hold a page to sign in at', async () => {
    renderAdding(() => ({ claude: { adding: { name: 'Dani', url: 'https://claude.example/secret-sign-in', paste: true } }, codex: {} }))
    await screen.findByRole('link', { name: /Open Claude/ })
    expect(JSON.stringify({ ...localStorage })).not.toContain('secret-sign-in')
  })
})

describe('ConnectAgent', () => {
  afterEach(() => {
    cleanup()
    forgetRemembered()
    localStorage.clear()
    vi.unstubAllGlobals()
  })

  /** The dashboard's own read of the person answers `name`. */
  const personIs = (name: string): void => {
    vi.stubGlobal('fetch', async (url: string) => new Response(JSON.stringify(url.endsWith('/onPerson') ? { ret: { name } } : { error: 'not here' }), { status: url.endsWith('/onPerson') ? 200 : 404 }))
  }

  test("the press is named for its agent and opens the window an account is added in, the person's own name in its field: one press starts the sign-in", async () => {
    personIs('Ada Lovelace')
    const calls: string[][] = []
    const { host } = hostFor(async args => {
      calls.push(args)
      return { ok: true, output: {} }
    })
    renderWithHost(<ConnectAgent list="claude" primary onEnded={() => {}} />, host)
    const press = await screen.findByRole('button', { name: 'Connect Claude Code' })
    expect(press.textContent).toBe('Claude')
    // The person is read before the window opens: the field opens with their name.
    await new Promise(resolve => setTimeout(resolve, 0))
    fireEvent.click(press)
    const dialog = await screen.findByRole('dialog', { name: 'Add a Claude account' })
    expect((within(dialog).getByRole('textbox', { name: 'Whose account' }) as HTMLInputElement).value).toBe('Ada')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Log in to Claude' }))
    await waitFor(() => expect(calls).toContainEqual(['add', 'claude', 'Ada']))
  })

  test("the card's own window leaves the field empty where an account of the agent already goes by the person's name", async () => {
    personIs('Ada Lovelace')
    renderAdding(() => ({ claude: {}, codex: {} }))
    await new Promise(resolve => setTimeout(resolve, 0))
    const dialog = await add('Claude Code')
    expect((within(dialog).getByRole('textbox', { name: 'Whose account' }) as HTMLInputElement).value).toBe('')
    cleanup()
    const codex = await (async () => {
      renderAdding(() => ({ claude: {}, codex: {} }))
      await new Promise(resolve => setTimeout(resolve, 0))
      return add('Codex')
    })()
    expect((within(codex).getByRole('textbox', { name: 'Whose account' }) as HTMLInputElement).value).toBe('Ada')
  })

  test('a sign-in started from the press, beside the card on one page, is followed in its own window: the card opens no second one', async () => {
    let underWay = false
    const { host } = hostFor(async args => {
      if (args[0] === 'adding') return { ok: true, output: underWay ? { claude: { adding: { name: 'Ada' } } } : {} }
      if (args[0] === 'add') underWay = true
      return { ok: true, output: {} }
    })
    renderWithHost(
      <>
        <ConnectAgent list="claude" primary onEnded={() => {}} />
        <Heading lists={LISTS} onChanged={() => {}} />
      </>,
      host,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Connect Claude Code' }))
    const dialog = await screen.findByRole('dialog', { name: 'Add a Claude account' })
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Whose account' }), { target: { value: 'Ada' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Log in to Claude' }))
    await screen.findByText(/Adding Ada's account/)
    await new Promise(resolve => setTimeout(resolve, 100))
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
  })

  test('a sign-in found under way opens no window here: the card does, so one sign-in never opens two', async () => {
    const { host } = hostFor(async args => ({ ok: true, output: args[0] === 'adding' ? { codex: { adding: { name: 'Dani' } } } : {} }))
    renderWithHost(<ConnectAgent list="codex" onEnded={() => {}} />, host)
    await screen.findByRole('button', { name: 'Connect Codex' })
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  test('on an agent\'s row, "Add account" opens the window, which says the other way, the terminal\'s; closed, the keyboard goes back to the press', async () => {
    const { host } = hostFor(async () => ({ ok: true, output: {} }))
    renderWithHost(<ConnectAgent list="codex" label="Add account" onEnded={() => {}} />, host)
    const press = await screen.findByRole('button', { name: 'Add a Codex account' })
    expect(press.textContent).toBe('Add account')
    press.focus()
    fireEvent.click(press)
    const dialog = await screen.findByRole('dialog', { name: 'Add a Codex account' })
    expect(dialog.textContent).toContain('Or in a terminal: codex login')
    await waitFor(() => expect(document.activeElement).toBe(within(dialog).getByRole('textbox', { name: 'Whose account' })))
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(press))
  })

  test("the page's primary press is painted, another is not", async () => {
    const { host } = hostFor(async () => ({ ok: true, output: {} }))
    renderWithHost(
      <>
        <ConnectAgent list="claude" primary onEnded={() => {}} />
        <ConnectAgent list="codex" onEnded={() => {}} />
      </>,
      host,
    )
    const claude = await screen.findByRole('button', { name: 'Connect Claude Code' })
    expect(claude.className).not.toBe(screen.getByRole('button', { name: 'Connect Codex' }).className)
  })

  test('opened at once, the window is there with no press, and closing it says so', async () => {
    const { host } = hostFor(async () => ({ ok: true, output: {} }))
    const onClosed = vi.fn()
    renderWithHost(<ConnectAgent list="codex" open onEnded={() => {}} onClosed={onClosed} />, host)
    const dialog = await screen.findByRole('dialog', { name: 'Add a Codex account' })
    expect(screen.queryByRole('button', { name: 'Connect Codex' })).toBeNull()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(onClosed).toHaveBeenCalled())
  })
})

describe("an account's open row", () => {
  /** The row's parts for `account` of Claude Code's, as the card draws them, on a host answering the changes with `answer`. */
  function renderRow(account: UiAccountProps['account'], answer: (args: string[]) => ModuleCallResult = () => ({ ok: true, output: {} })) {
    const { host, change } = hostFor(async args => (args[0] === 'adding' ? { ok: true, output: {} } : answer(args)))
    const onChanged = vi.fn()
    const props: UiAccountProps = { list: 'claude', account, busy: false, onChanged }
    renderWithHost(
      <>
        <RenameAccount {...props} />
        <AccountPresses {...props} />
      </>,
      host,
    )
    return { change, onChanged }
  }

  test("renames the account, the field opening on the name the row shows; a teammate's has no field", async () => {
    const { change, onChanged } = renderRow({ name: 'This computer', shown: 'Ada', own: true, of: 'ada', mine: true })
    const field = screen.getByRole('textbox', { name: 'Account name' }) as HTMLInputElement
    expect(field.value).toBe('Ada')
    // The same name is nothing to save.
    expect((screen.getByRole('button', { name: 'Rename' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(field, { target: { value: ' Ada at work ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }))
    await waitFor(() => expect(change).toHaveBeenCalledWith(['rename', 'claude', 'This computer', 'Ada at work']))
    await waitFor(() => expect(onChanged).toHaveBeenCalledWith(undefined))
    cleanup()
    renderRow({ name: 'Rom', shown: 'Rom', own: false, of: "@rom's", mine: false, shared: true })
    expect(screen.queryByRole('textbox', { name: 'Account name' })).toBeNull()
    expect(screen.queryByRole('button')).toBeNull()
  })

  test('an added account has Remove, which asks first: the question takes its place, the keyboard on its Cancel, and only its own press runs the command', async () => {
    const { change } = renderRow({ name: 'Here', shown: 'Here', own: false })
    const remove = screen.getByRole('button', { name: "Remove Here's account" })
    remove.focus()
    fireEvent.click(remove)
    expect(screen.getByText(/its login is taken off this computer/)).toBeTruthy()
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' })))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Remove'))
    expect(change).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: "Remove Here's account" }))
    fireEvent.click(within(screen.getByRole('group', { name: "Remove Here's account" })).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(change).toHaveBeenCalledWith(['remove', 'claude', 'Here']))
  })

  test("the command's refusal goes to the card, to say", async () => {
    const { onChanged } = renderRow({ name: 'B', shown: 'B', own: false }, () => ({ ok: false, error: 'There is no claude account named B.' }))
    fireEvent.click(screen.getByRole('button', { name: "Remove B's account" }))
    fireEvent.click(within(screen.getByRole('group', { name: "Remove B's account" })).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(onChanged).toHaveBeenCalledWith('There is no claude account named B.'))
  })

  test("the person's own login has no Remove: logging it out is the card's", () => {
    renderRow({ name: 'This computer', shown: 'Ada', own: true })
    expect(screen.queryByRole('button', { name: "Remove Ada's account" })).toBeNull()
  })

  test("on a team, the person's account is shared with a press, beside the warning that the services' terms forbid it, and nothing of rate limits (#2930)", async () => {
    const { change } = renderRow({ name: 'Dani 2', shown: 'Dani 2', own: false, of: 'yours', mine: true })
    expect(screen.getByText(SHARING_WARNING)).toBeTruthy()
    expect(SHARING_WARNING).toBe("⚠️ Anthropic's and OpenAI's terms forbid sharing an account with anyone else.")
    expect(document.body.textContent).not.toMatch(/limit/i)
    fireEvent.click(screen.getByRole('button', { name: 'Share Dani 2 with the team' }))
    await waitFor(() => expect(change).toHaveBeenCalledWith(['share', 'claude', 'Dani 2', 'on']))
    cleanup()
    renderRow({ name: 'Dani 2', shown: 'Dani 2', own: false, of: 'yours', mine: true, shared: true })
    expect(screen.getByRole('button', { name: 'Stop sharing Dani 2' })).toBeTruthy()
    cleanup()
    // Off a team, nothing is shared, and nothing warns.
    renderRow({ name: 'Dani 2', shown: 'Dani 2', own: false })
    expect(screen.queryByText(SHARING_WARNING)).toBeNull()
  })

  test('an added account signed out: Sign in again opens the window named for it, its name in the field, and starts nothing by itself', async () => {
    const { change } = renderRow({ name: 'Dani', shown: 'Dani', own: false, signedOut: true })
    fireEvent.click(screen.getByRole('button', { name: 'Sign in to Dani again' }))
    const window = await screen.findByRole('dialog', { name: 'Sign in to Dani again' })
    expect((within(window).getByRole('textbox') as HTMLInputElement).value).toBe('Dani')
    expect(change).not.toHaveBeenCalled()
  })
})

test("the heading's Add is words with no fill, under the pointer and with its menu open: no block over the card", async () => {
  renderAdding(() => ({ claude: {}, codex: {} }))
  const press = await screen.findByRole('button', { name: 'Add an account' })
  const classes = press.className.split(' ')
  expect(classes).toContain('data-[popup-open]:bg-transparent')
  expect(classes.some(name => /^(hover|data-\[popup-open\]):bg-(?!transparent)/.test(name))).toBe(false)
})
