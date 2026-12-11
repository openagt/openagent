// The boards' states in a design's address (`?view=page.html:a-240-dark`): what a board said last,
// so Copy link opens the same view, and the board starts in it on load.

/** The states an address's query keeps, by board. */
export function statesOf(search: string): Record<string, string> {
  const states: Record<string, string> = {}
  for (const view of new URLSearchParams(search).getAll('view')) {
    const at = view.indexOf(':')
    if (at > 0 && at < view.length - 1) states[view.slice(0, at)] = view.slice(at + 1)
  }
  return states
}

/** A query with `states` in place of the ones it kept, the rest of it as it was. */
export function withStates(search: string, states: Readonly<Record<string, string>>): string {
  const query = new URLSearchParams(search)
  query.delete('view')
  for (const [file, state] of Object.entries(states)) query.append('view', `${file}:${state}`)
  return query.toString()
}
