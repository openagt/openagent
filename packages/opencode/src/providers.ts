import type { LoginProvider, SignInSaid } from '@openagt/agent-driver'
import { providerName } from './account-files.js'
import type { Ask } from './server.js'

// The providers OpenCode can be signed in to, and a sign-in at one, as OpenCode's own server does it
// (2.7.0): with an API key, or on the provider's page, where a code is typed or one is brought back.

/** The providers offered before the rest. */
const COMMON = ['openai', 'github-copilot', 'openrouter']

/** What a sign-in asks beside the login itself. */
interface Field {
  key: string
  required?: boolean
  default?: unknown
  options?: { value: unknown }[]
  /** It is asked only after an answer to another. */
  when?: unknown[]
}

interface Method {
  /** `key`, `oauth`, and ones not offered here: an environment variable, this computer's login at a cloud. */
  type: string
  id?: string
  form?: Field[]
}

interface Integration {
  id: string
  name: string
  methods: Method[]
}

/** A sign-in on a provider's page, as OpenCode says it goes. */
interface Attempt {
  attemptID: string
  url: string
  instructions?: string
  /** `auto`: OpenCode hears of the sign-in by itself; `code`: it waits for the code the page shows. */
  mode: 'auto' | 'code'
  /** The address the page ends on can be brought back too, for a browser on another device. */
  paste?: boolean
}

interface AttemptStatus {
  status: 'pending' | 'complete' | 'failed' | 'expired'
  message?: string
}

const LOOK_MS = 1_000
/** How long the server takes at most to know its providers: none for its first moment, then with no sign-in pages. */
const KNOWN_MS = 8_000
/** How long a model may take to be there: each provider's come in on their own. */
const MODEL_MS = 4_000
const AGAIN_MS = 200

const pause = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms))

/** What `read` gives once it is enough, asked again until then, at most for `ms`. */
async function once<T>(read: () => Promise<T>, enough: (value: T) => boolean, ms: number): Promise<T> {
  const until = Date.now() + ms
  for (;;) {
    const value = await read()
    if (enough(value) || Date.now() > until) return value
    await pause(AGAIN_MS)
  }
}

const integrations = (ask: Ask): Promise<Integration[]> => once(() => ask('GET', '/api/integration') as Promise<Integration[]>, all => all.some(({ id, methods }) => id === 'openai' && methods.some(({ type }) => type === 'oauth')), KNOWN_MS)

/** The answers to what a sign-in asks, where each has one without the person: what it offers first. None where it has not (an address of their own). */
function answersTo(form: readonly Field[] = []): Record<string, unknown> | undefined {
  const answers: Record<string, unknown> = {}
  for (const { key, required, when, options, default: usual } of form) {
    const answer = usual ?? options?.[0]?.value
    if (when !== undefined) continue
    if (answer !== undefined) answers[key] = answer
    else if (required) return undefined
  }
  return answers
}

/** The way in on a provider's page: the one that gives a code to type first, as it works from any device. */
function pageOf({ methods }: Integration): (Method & { id: string }) | undefined {
  const pages = methods.filter((method): method is Method & { id: string } => method.type === 'oauth' && method.id !== undefined && answersTo(method.form) !== undefined)
  return pages.find(({ id }) => /device|headless/.test(id)) ?? pages[0]
}

const keyOf = ({ methods }: Integration): Method | undefined => methods.find(({ type, form }) => type === 'key' && answersTo(form) !== undefined)

/** Every provider there is a way in to: the common ones, then the rest by their names. */
export async function listProviders(ask: Ask): Promise<LoginProvider[]> {
  const rank = (id: string): number => (COMMON.includes(id) ? COMMON.indexOf(id) : COMMON.length)
  return (await integrations(ask))
    .flatMap((one): LoginProvider[] => {
      const [page, key] = [pageOf(one) !== undefined, keyOf(one) !== undefined]
      if (!page && !key) return []
      return [{ id: one.id, name: providerName(one.id, one.name, !page), ...(page ? { page: true as const } : {}), ...(key ? { key: true as const } : {}), ...(COMMON.includes(one.id) ? { common: true as const } : {}) }]
    })
    .sort((a, b) => rank(a.id) - rank(b.id) || a.name.localeCompare(b.name))
}

/** The logins at `provider`, by their ids. */
const loginsAt = async (ask: Ask, provider: string): Promise<string[]> => ((await ask('GET', '/api/credential')) as { id: string; integrationID?: string }[]).flatMap(({ id, integrationID }) => (integrationID === provider ? [id] : []))

/** Take the logins at `provider` off. */
export async function signOutAt(ask: Ask, provider: string): Promise<void> {
  for (const id of await loginsAt(ask, provider)) await ask('DELETE', `/api/credential/${id}`)
}

/** Sign in to `provider`, in place of an earlier login there. Why not, where it does not go through. */
export async function signInAt(ask: Ask, provider: string, key: string | undefined, said: SignInSaid): Promise<string | undefined> {
  const one = (await integrations(ask)).find(({ id }) => id === provider)
  if (one === undefined) return `OpenCode has no model provider ${provider}.`
  const before = await loginsAt(ask, provider)
  const at = `/api/integration/${encodeURIComponent(provider)}/connect`
  const label = providerName(one.id, one.name, key !== undefined)
  if (key !== undefined) {
    if (!keyOf(one)) return `OpenCode takes no API key for ${label} here. Sign in to it with \`opencode auth login\` in a terminal.`
    await ask('POST', `${at}/key`, { key, label })
  } else {
    const failed = await onPage(ask, `${at}/oauth`, one, label, said)
    if (failed !== undefined) return failed
  }
  for (const id of before) await ask('DELETE', `/api/credential/${id}`)
  return undefined
}

/** A sign-in on the provider's page, until it went through or not. */
async function onPage(ask: Ask, at: string, one: Integration, label: string, said: SignInSaid): Promise<string | undefined> {
  const page = pageOf(one)
  if (!page) return `${label} has no sign-in page. Use an API key.`
  const attempt = (await ask('POST', at, { methodID: page.id, label, answer: answersTo(page.form) })) as Attempt
  const here = `${at}/${attempt.attemptID}`
  if (!/^https?:\/\//.test(attempt.url)) return `${label} gave no page to sign in at.`
  const give = (code: string): void => void ask('POST', `${here}/complete`, { code }).catch(() => said.onRefused?.())
  const code = /\bcode:?\s+([A-Z0-9][A-Z0-9-]{3,})/i.exec(attempt.instructions ?? '')?.[1]
  const stop = async (why: string): Promise<string> => (await ask('DELETE', here).catch(() => {}), why)
  if (code !== undefined) said.onCode?.(code, attempt.url)
  else if (attempt.mode === 'code' || attempt.paste) said.onLink?.(attempt.url, brought => (give(brought), true))
  else if (said.onUrl) said.onUrl(attempt.url)
  else return stop(`${label}'s sign-in page works only in a browser on this computer, which has none. Use an API key.`)
  for (;;) {
    if (said.signal?.aborted) return stop('The sign-in was cancelled.')
    const { status, message } = (await ask('GET', here)) as AttemptStatus
    if (status === 'complete') return undefined
    if (status === 'failed') return message ?? 'The sign-in did not go through.'
    if (status === 'expired') return 'Nobody signed in in time. Start again.'
    await pause(LOOK_MS)
  }
}

/** Whether the account the server is on has `model`. */
export async function hasModel(ask: Ask, model: string): Promise<boolean> {
  const there = (all: { id: string; providerID: string }[]): boolean => all.some(({ id, providerID }) => `${providerID}/${id}` === model)
  return there(await once(() => ask('GET', '/api/model') as Promise<{ id: string; providerID: string }[]>, there, MODEL_MS))
}
