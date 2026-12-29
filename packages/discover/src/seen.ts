import { defineSetting } from '@openagt/plugins'

/** Every tip, by its id, in the order the card and the page list them. */
export const TIPS = ['team', 'agent-account', 'profiles', 'plugins', 'automations', 'repos', 'notifications', 'plugin-api'] as const

export type TipId = (typeof TIPS)[number]

/** What one person has seen of the tips. */
export interface Seen {
  /** The tips they opened. */
  opened: TipId[]
  /** They opened the page that lists them all. */
  visited: boolean
}

/** Whether `value` names a tip. */
export function isTip(value: unknown): value is TipId {
  return (TIPS as readonly unknown[]).includes(value)
}

/** The tips a person opened: one that is no tip any more is passed over. */
export const OPENED = defineSetting<TipId[]>({
  key: 'discover.opened',
  scope: 'person',
  perPerson: true,
  default: [],
  parse: value => (Array.isArray(value) ? TIPS.filter(tip => value.includes(tip)) : undefined),
})

/** Whether a person opened the page. */
export const VISITED = defineSetting<boolean>({
  key: 'discover.visited',
  scope: 'person',
  perPerson: true,
  default: false,
  parse: value => (typeof value === 'boolean' ? value : undefined),
})
