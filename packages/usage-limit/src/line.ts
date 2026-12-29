import { defineSetting } from '@openagt/plugins'

/** How far either side of an account's quota boundary the line reaches, in percentage points (#960): what the usage card's handle and the Settings entry hold it to. */
export const MAX_SPEND_OFFSET = 50

/**
 * Where automations stop on every account of this computer, the handle on the Overview's usage
 * card: how far past the quota boundary of an account's week a run an automation starts by itself
 * may still start on it, in percentage points, within {@link MAX_SPEND_OFFSET} either way; half a
 * day of the week's allowance until it is moved. One line for the computer, whoever's account it
 * is and whoever the run is for. A number that is not one reads as unset.
 */
export const LINE = defineSetting<number>({
  key: 'usage-limit.line',
  scope: 'computer',
  default: 100 / 14,
  parse: value => (typeof value === 'number' && Number.isFinite(value) ? Math.min(Math.max(value, -MAX_SPEND_OFFSET), MAX_SPEND_OFFSET) : undefined),
})
