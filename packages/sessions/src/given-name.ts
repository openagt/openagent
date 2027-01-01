import type { RunCard } from './record.js'

/**
 * `card` by the name a person gave the run, where its record says one: the run's own process keeps a card
 * of its own, never told of that name, and writes it over the record as each of its legs ends.
 */
export function byGivenName(card: RunCard, record: RunCard | undefined): RunCard {
  return record?.renamed && record.title !== undefined ? { ...card, title: record.title, renamed: true } : card
}
