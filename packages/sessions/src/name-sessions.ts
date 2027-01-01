import { defineSetting } from '@openagt/plugins'

/**
 * Each session started on this computer is named by a small model, in a few words; off,
 * a session is listed by what it was asked. A Start that brings a name of its own is named that.
 */
export const NAME_SESSIONS = defineSetting<boolean>({
  key: 'agent-driver.name-runs',
  scope: 'computer',
  perPerson: true,
  default: true,
  parse: value => (typeof value === 'boolean' ? value : undefined),
})
