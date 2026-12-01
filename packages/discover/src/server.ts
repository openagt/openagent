import { act, read, type RpcComputerHost } from '@openagt/hooks/rpc'
import { isTip, OPENED, VISITED, type Seen, type TipId } from './seen.js'

// discover's server part (`@openagt/hooks/rpc`): what the person has seen of the tips, read and
// saved in no project, each person's apart on a machine shared by a team. What a caller sends is
// checked here, whatever its type says: it comes from a page.

export type { Seen, TipId } from './seen.js'

async function seenOf(host: RpcComputerHost): Promise<Seen> {
  const [opened, visited] = await Promise.all([host.settings.get(OPENED), host.settings.get(VISITED)])
  return { opened, visited }
}

/** What the person has seen of the tips. */
export const seen = read((host: RpcComputerHost, _input: object): Promise<Seen> => seenOf(host))

/** The person opened a tip. */
export const openTip = act(async (host: RpcComputerHost, input: { tip: TipId }): Promise<Seen> => {
  if (!isTip(input.tip)) throw new Error('That is no tip.')
  const opened = await host.settings.get(OPENED)
  if (!opened.includes(input.tip)) await host.settings.set(OPENED, [...opened, input.tip])
  return seenOf(host)
})

/** The person opened the page. */
export const visitPage = act(async (host: RpcComputerHost, _input: object): Promise<Seen> => {
  await host.settings.set(VISITED, true)
  return seenOf(host)
})
