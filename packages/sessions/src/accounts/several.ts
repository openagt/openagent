import { defineSetting } from '@openagt/plugins'

/**
 * Whether a coding agent has several accounts on this computer ("Several accounts per agent", on the
 * Coding agent accounts card in Settings): accounts added beside the person's own login, a session
 * going on on the next free one at a usage limit. Off, each agent has one account, the one its
 * sessions run on (`oneAccount`, `accounts.ts`), and another is added only where it has none.
 */
export const SEVERAL_ACCOUNTS = defineSetting<boolean>({
  key: 'agent-driver.several-accounts',
  scope: 'computer',
  default: false,
  parse: value => (typeof value === 'boolean' ? value : undefined),
})
