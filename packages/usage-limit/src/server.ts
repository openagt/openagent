import { act, read, type RpcComputerHost } from '@openagt/hooks/rpc'
import { LINE } from './line.js'

// usage-limit's server part (`@openagt/hooks/rpc`): the line the usage card's handle and the
// plugin's Settings entry read and move, in no project, since it is this computer's.

/** Where automations stop on every account of this computer, in points from each account's quota boundary. */
export const line = read((host: RpcComputerHost, _input: object): Promise<number> => host.settings.get(LINE))

/** Move the line, held to the handle's reach. Answers the line as saved. */
export const saveLine = act(async (host: RpcComputerHost, input: { points: number }): Promise<number> => {
  const points = LINE.parse(input.points)
  if (points === undefined) throw new Error('a line is a number of percentage points')
  await host.settings.set(LINE, points)
  return host.settings.get(LINE)
})
