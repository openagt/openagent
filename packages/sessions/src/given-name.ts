import type { SessionCard } from './record.js'

/**
 * `card` by the name a person gave the session, where its record says one: the session's own process keeps a card
 * of its own, never told of that name, and writes it over the record as each of its legs ends.
 */
export function byGivenName(card: SessionCard, record: SessionCard | undefined): SessionCard {
  return record?.renamed && record.title !== undefined ? { ...card, title: record.title, renamed: true } : card
}
