import { join } from 'node:path'
import { nodeTicketsFs } from './tickets.js'

// The run behind a claim, read off its card in the project's data, in the format the `logs` skill
// documents: `agents/<who>/<id>.json`, or `sessions/<who>/<id>.json` for a session with no project
// that worked on a copy of it. The card is read here rather than with agent-driver, whose own tests
// need the github package, which needs this one.

const RUN_DIRS = ['agents', 'sessions'] as const

/** The statuses of a run that is over. Any other goes on: `running`, `waiting` on an answer, `paused` while OpenAgent restarts. */
const ENDED: readonly unknown[] = ['done', 'stopped', 'failed']

/** A run holding a ticket: whether it ended, and the pull request its card names. */
export interface HoldingRun {
  ended: boolean
  pr?: string
}

/** The run `holder` names, in the project's data at `dir`; `undefined` when it names none: a person's branch, or a run recorded elsewhere. */
export async function holdingRun(dir: string, holder: string): Promise<HoldingRun | undefined> {
  const fs = nodeTicketsFs()
  for (const runs of RUN_DIRS) {
    for (const person of await fs.list(join(dir, runs))) {
      const json = await fs.read(join(dir, runs, person, `${holder}.json`))
      if (json !== undefined) return cardOf(json)
    }
  }
  return undefined
}

function cardOf(json: string): HoldingRun | undefined {
  try {
    const card = JSON.parse(json) as { status?: unknown; pr?: { url?: unknown } } | null
    const pr = card?.pr?.url
    return { ended: ENDED.includes(card?.status), ...(typeof pr === 'string' ? { pr } : {}) }
  } catch {
    return undefined
  }
}
