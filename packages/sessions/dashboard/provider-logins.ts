import type { AccountLimit, ProviderLogin } from '@openagt/agent-driver/browser'
import { keptOutWords } from './accounts.js'
import { planOf } from '@openagt/util-ui-components/usage'

// The logins of an account that holds several (OpenCode's), in words: which plan or key pays.

/** A login in a few words: "ChatGPT Plus", "GitHub Copilot", "OpenRouter API key". */
export function loginWords({ name, plan, key }: ProviderLogin): string {
  return [name, key ? 'API key' : planOf('codex', plan).label].filter(Boolean).join(' ')
}

/** What an account runs on: "ChatGPT Plus, GitHub Copilot, and the free models". */
export function paidBy(logins: readonly ProviderLogin[]): string {
  const words = logins.map(loginWords)
  return words.length === 0 ? 'the free models only, no login' : `${words.join(', ')}${words.length > 1 ? ',' : ''} and the free models`
}

/** What keeps an account out at one of its logins now: "ChatGPT: limited, resets in 2 h". */
export function limitsWords(limits: Readonly<Record<string, AccountLimit>>, logins: readonly ProviderLogin[], now: number): string[] {
  return Object.entries(limits).flatMap(([provider, { limitedUntil, refused }]) =>
    limitedUntil !== undefined && limitedUntil > now ? [`${logins.find(login => login.provider === provider)?.name ?? provider}: ${keptOutWords({ limitedUntil, refused }, now)}`] : [],
  )
}
