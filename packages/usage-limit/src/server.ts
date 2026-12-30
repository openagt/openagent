import { act, read, type RpcComputerHost } from '@openagt/ui/rpc'
import { LINE } from './line.js'

// usage-limit's server part (`@openagt/ui/rpc`): the line its Settings entry reads and
// moves, in no project, since it is this computer's.

/** Where automations stop on every account of this computer, in points from an even pace ({@link LINE}). */
export const line = read((host: RpcComputerHost, _input: object): Promise<number> => host.settings.get(LINE))

/** Move the line, held to half days within its reach. Answers the line as saved. */
export const saveLine = act(async (host: RpcComputerHost, input: { points: number }): Promise<number> => {
  const points = LINE.parse(input.points)
  if (points === undefined) throw new Error('a line is a number of percentage points')
  await host.settings.set(LINE, points)
  return host.settings.get(LINE)
})
