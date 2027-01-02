import { afterEach, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { forgetRemembered, type ModuleCallResult } from '@openagt/ui/module'
import { fakeHost, renderWithHost } from '@openagt/ui/module/testing'

vi.mock('./parts/server.js', async original => ({ ...(await original<object>()), sessionsServer: { atWork: async () => [] } }))
const { AccountsCard, UsageCard } = await import('./AccountsCard.js')

// OpenCode's accounts on the card: each a person, with a login at each of several providers.

const PROVIDERS = [
  { id: 'openai', name: 'ChatGPT', page: true, key: true, common: true },
  { id: 'openrouter', name: 'OpenRouter', key: true, common: true },
  { id: 'anthropic', name: 'Anthropic', key: true },
]
const CHATGPT = { provider: 'openai', name: 'ChatGPT', email: 'rom@example.com', plan: 'plus' }
const rom = (logins: object[], more: object = {}) => ({ name: 'Rom', own: false, signedInAs: { logins }, ...more })

/** The card on a computer whose OpenCode accounts are `accounts` beside its own, and which says `adding` of a sign-in. Both may change as the test goes. */
function renderCard(at: { accounts: object[]; adding?: object; refuse?: string }, Card = AccountsCard) {
  const changes: { args: string[]; code?: string }[] = []
  const callComputer = vi.fn(async (name: string, input: object): Promise<ModuleCallResult> => {
    if (name === 'changeAccounts') return changes.push(input as { args: string[] }), at.refuse !== undefined ? { ok: false, error: at.refuse } : { ok: true, output: {} }
    if (name === 'list') return { ok: true, output: { claude: [], codex: [], opencode: [{ name: 'This computer', own: true }, ...at.accounts], notInstalled: [], ofProviders: ['opencode'] } }
    return { ok: true, output: name === 'providers' ? PROVIDERS : name === 'adding' ? { opencode: at.adding ?? {} } : name === 'states' ? [] : {} }
  })
  renderWithHost(<Card />, fakeHost('@openagt/sessions', { callComputer }))
  return changes
}

afterEach(() => {
  cleanup()
  forgetRemembered()
  localStorage.clear()
})

const openAdd = async (): Promise<HTMLElement> => {
  const trigger = await screen.findByRole('button', { name: 'Add an account' })
  await waitFor(() => {
    if (trigger.getAttribute('aria-expanded') !== 'true') fireEvent.click(trigger)
    if (trigger.getAttribute('aria-expanded') !== 'true') throw new Error('the menu did not open')
  })
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Add an OpenCode account' }))
  const dialog = await screen.findByRole('dialog', { name: 'Add an OpenCode account' })
  await within(dialog).findByText('OpenRouter')
  return dialog
}
const type = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } })

test("each account says its logins, and the limit of one; this computer's own is there with none, as the free models need none", async () => {
  renderCard({ accounts: [rom([CHATGPT, { provider: 'openrouter', name: 'OpenRouter', key: true }], { limits: { openai: { limitedUntil: Date.now() + 2 * 3_600_000 + 1_000 } } })] })
  const row = async (name: string) => (await screen.findByRole('button', { name: `Details of ${name}` })).closest('li')!.textContent
  expect(await row('This computer')).toContain('The free models only, no login')
  expect(await row('Rom')).toContain('ChatGPT Plus, OpenRouter API key, and the free models')
  expect(await row('Rom')).toMatch(/ChatGPT: limited, resets in 2 h/)
  fireEvent.click(screen.getByRole('button', { name: 'Details of Rom' }))
  expect(screen.getByText(/rom@example\.com/)).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Check Rom again' })).toBeTruthy()
})

test('a person is added by their first login, and the window stays for the next', async () => {
  const at: Parameters<typeof renderCard>[0] = { accounts: [] }
  const changes = renderCard(at)
  const dialog = within(await openAdd())
  type(dialog.getByLabelText('Name'), 'This computer')
  expect((dialog.getByRole('button', { name: 'Sign in to ChatGPT' }) as HTMLButtonElement).disabled).toBe(true)
  expect(dialog.getByRole('alert').textContent).toContain('There is an account named This computer already.')
  type(dialog.getByLabelText('Name'), 'Rom')
  fireEvent.click(dialog.getByRole('button', { name: 'Use an API key for OpenRouter' }))
  const key = dialog.getByLabelText('API key for OpenRouter') as HTMLInputElement
  expect(key.type).toBe('password')
  type(key, 'sk-1')
  at.accounts = [rom([{ provider: 'openrouter', name: 'OpenRouter', key: true }])]
  fireEvent.click(dialog.getByRole('button', { name: 'Save' }))
  expect(await dialog.findByRole('button', { name: 'Sign out of OpenRouter' })).toBeTruthy()
  expect(changes).toEqual([{ args: ['add', 'opencode', 'Rom', 'openrouter', '--key'], code: 'sk-1' }])
  expect(dialog.queryByLabelText('API key for OpenRouter')).toBeNull()
  fireEvent.click(dialog.getByRole('button', { name: 'Sign in to ChatGPT' }))
  await waitFor(() => expect(changes.at(-1)).toEqual({ args: ['add', 'opencode', 'Rom', 'openai'] }))
  fireEvent.click(dialog.getByRole('button', { name: 'Done' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
})

test("a sign-in on a provider's page: the code to type there, for the name it was begun with", async () => {
  const changes = renderCard({ accounts: [], adding: { adding: { name: 'Rom', provider: 'openai', code: 'ABCD-1234', url: 'https://auth.openai.com/codex/device' } } })
  const dialog = within(await screen.findByRole('dialog', { name: 'Add an OpenCode account' }))
  expect(await dialog.findByText('ABCD-1234')).toBeTruthy()
  expect((dialog.getByLabelText('Name') as HTMLInputElement).value).toBe('Rom')
  expect(dialog.getByRole('link', { name: 'Open the page ↗' }).getAttribute('href')).toBe('https://auth.openai.com/codex/device')
  fireEvent.click(dialog.getByRole('button', { name: 'Cancel sign-in' }))
  await waitFor(() => expect(changes).toEqual([{ args: ['add-cancel', 'opencode'] }]))
})

test('an account there takes another login and loses one; any provider is found by its name, and why a sign-in failed is said at it', async () => {
  const at: Parameters<typeof renderCard>[0] = { accounts: [rom([CHATGPT])] }
  const changes = renderCard(at)
  fireEvent.click(await screen.findByRole('button', { name: 'Details of Rom' }))
  fireEvent.click(screen.getByRole('button', { name: 'Logins of Rom' }))
  const dialog = within(await screen.findByRole('dialog', { name: "Rom's OpenCode logins" }))
  expect(dialog.queryByLabelText('Name')).toBeNull()
  expect(await dialog.findByText('rom@example.com, Plus plan')).toBeTruthy()
  fireEvent.click(dialog.getByRole('button', { name: 'Sign out of ChatGPT' }))
  await waitFor(() => expect(changes.at(-1)).toEqual({ args: ['sign-out', 'opencode', 'Rom', 'openai'] }))
  fireEvent.click(await dialog.findByRole('button', { name: 'Search the model providers' }))
  type(dialog.getByRole('textbox', { name: 'Search the model providers' }), 'anth')
  at.refuse = 'The key was refused'
  await waitFor(() => expect((dialog.getByRole('button', { name: 'Use an API key for Anthropic' }) as HTMLButtonElement).disabled).toBe(false))
  fireEvent.click(dialog.getByRole('button', { name: 'Use an API key for Anthropic' }))
  type(dialog.getByLabelText('API key for Anthropic'), 'sk-2')
  fireEvent.click(dialog.getByRole('button', { name: 'Save' }))
  const row = dialog.getByText('Anthropic').closest('li')!
  expect((await within(row).findByRole('alert')).textContent).toBe('The key was refused')
})

test("the Overview's usage card leaves OpenCode out, as it says no usage", async () => {
  renderCard({ accounts: [rom([CHATGPT])] }, UsageCard)
  await screen.findByRole('region', { name: 'Codex' })
  expect(screen.queryByRole('button', { name: 'Details of Rom' })).toBeNull()
})
