import type { TeamCaller } from '@openagt/hooks'
import { asCaller } from '../team/caller.js'
import { onCodingAgents } from './agents.js'
import { onAttention } from './attention.js'
import { onModules } from './modules.js'
import { onProjects } from './projects.js'
import { onPeople } from './people.js'
import { onModuleAgents, onOverview, onWaiting } from './reads.js'
import { contextProjects } from './context.js'

// An OpenAgent just started has read nothing yet, and every update starts it again: the first page
// then waited for all of it, 1.5 to 1.9 s on the daemon against 0.2 s once it was read (the pull
// requests of every project, the accounts, the coding agents' models: 244 programs started). So the
// dashboard asks itself what a page asks first, as it comes up, for each person who may open one:
// their answers are kept (`kept-reads.ts`), and what is read beneath them is read.

/** The reads of a page's first batch that are slow before anything was read, the slowest first: each took 0.3 to 1.5 s alone. */
const FIRST_READS: readonly (() => Promise<unknown>)[] = [onWaiting, () => onAttention(null), onProjects, onCodingAgents, onModules, onOverview]

/**
 * Ask what a page asks first, for each of `people` in turn, as their page will (none: the one
 * person of a machine no team shares). The first reads what all of them share; a read that fails
 * is the page's to ask again. Never throws.
 */
export async function readAhead(people: readonly (TeamCaller | undefined)[]): Promise<void> {
  for (const person of people) await asCaller(person, () => Promise.allSettled([...FIRST_READS.map(async read => read()), runsOfEachProject()]))
}

/** Each project's runs, and who their people are at its git host, a question to the host per person: what a list of its sessions shows. */
async function runsOfEachProject(): Promise<void> {
  const projects = await contextProjects().list()
  await Promise.allSettled(
    projects.map(async project => {
      const people = new Set((await onModuleAgents(project.id)).flatMap(run => run.person ?? []))
      await onPeople(project.id, [...people])
    }),
  )
}
