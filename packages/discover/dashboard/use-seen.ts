import { computerRpcClient, useModuleHost, usePolled, type ReadState } from '@openagt/ui/module'
import type { Seen, TipId } from '../src/seen.js'

/** Read again this often while the page is open: another browser of the person's may open one. */
const EVERY_MS = 60_000

const NOTHING: Seen = { opened: [], visited: false }

/** What the person has seen of the tips, as the module's parts read it, and what they open. */
export interface SeenRead {
  value: Seen
  state: ReadState
  failing: boolean
  openTip: (tip: TipId) => void
  visitPage: () => void
}

/** What the person has seen, kept in this browser for the next visit, so a card that is gone is never drawn while it is read. */
export function useSeen(): SeenRead {
  const host = useModuleHost()
  const server = computerRpcClient<typeof import('../src/server.js')>(host)
  const { value, state, failing, reload } = usePolled<Seen>(() => server.seen({}), NOTHING, EVERY_MS, [host], { remember: 'discover:seen', stored: true })
  // One that could not be saved stays as it was: the tip is still new, and nothing the person asked for failed.
  const saved = (saving: Promise<unknown>): void => void saving.then(reload, () => {})
  return {
    value,
    state,
    failing,
    openTip: tip => saved(server.openTip({ tip })),
    visitPage: () => saved(server.visitPage({})),
  }
}
