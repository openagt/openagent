import { useEffect, useMemo, useState } from 'react'
import type { AgentMeta, RecentAgent } from '../../src/index.js'
import { STARTING_AT_MOST_MS } from '../../src/client.js'
import { onAgents, onRecentAgents } from '../rpc/reads.js'
import { usePolled, type ReadState } from './use-async.js'
import { runsAgain, useRunsPace } from './runs-changed.js'
import { useNamesRuns } from './agents.js'
import { awaitingName } from './agent-label.js'

// The runs the shell lists, polled: the selected project's agents (live + archived), and every
// project's when all projects show. Owned by the shell so both the Runs rail and the main pane read
// one list: the rail renders the rows, the pane routes the selected agent to its live view or replay
// by that agent's status.
//
// An agent just started (`starting`) is read more often while it is set up: until it is in the
// list, its card names its branch and its name has come. Its card says each step as the runner
// makes it, and at one read every two seconds a step that took one second was never seen, and a
// name that came was shown up to two seconds late. Never for longer than `STARTING_AT_MOST_MS`: an
// agent that runs elsewhere may name no branch here.
const STARTING_EVERY_MS = 400

/**
 * The pace of a list read while a run just started is waited for: `everyMs` from when the run (or
 * its start) is given to the setter, for at most {@link STARTING_AT_MOST_MS}, else `pace`. Another
 * run starts the wait over, and `false` ends it.
 */
function useStartPace(everyMs: number, pace: number): [number, (waited: string | number | false) => void] {
  const [wait, setWait] = useState<string | number | false>(false)
  const [over, setOver] = useState(false)
  useEffect(() => {
    setOver(false)
    if (wait === false) return
    const stop = setTimeout(() => setOver(true), STARTING_AT_MOST_MS)
    return () => clearTimeout(stop)
  }, [wait])
  return [wait !== false && !over ? everyMs : pace, setWait]
}

/** A project's runs as read, and the run they were read with whole (`open`). */
interface Listed {
  open: string | null
  agents: AgentMeta[]
}

/** Stable initial for a project's runs, so it does not churn on every render. */
const NO_AGENTS: Listed = { open: null, agents: [] }

/** What only a run's own page reads of it, which a list sends of the run open on the page alone (`onAgents`). */
type OwnPart = Pick<AgentMeta, 'intent' | 'resumeCommand' | 'options'>

/** The last whole read of each run opened on this page, by project and run: a run opened anew shows it until the list is read with it whole. */
const opened = new Map<string, OwnPart>()

/**
 * `everyMs`: how often the list is read, every two seconds by default, for a run's page whose
 * status a person watches; a page that only shows the list beside it (the Overview) reads it less.
 * While the daemon tells the page of each change of the runs, the list is read at each change, and
 * polled only as a safety (`runs-changed.ts`). `open`: the run on the page, the one row read whole
 * (its whole prompt, its options and its resume command, which the other rows are sent without).
 */
export function useAgents(projectId: string | null, starting: string | null = null, everyMs = 2000, open: string | null = null): { agents: AgentMeta[]; reload: () => void; state: ReadState } {
  const [pace, waitFor] = useStartPace(STARTING_EVERY_MS, useRunsPace(everyMs))
  // Kept for the next visit: the rail and composer can show the last list, with its coding accounts, while it is read again.
  const { value: read, reload, state } = usePolled<Listed>(
    projectId ? () => onAgents(projectId, open ?? undefined).then(agents => ({ open, agents })) : null,
    NO_AGENTS,
    pace,
    [projectId, open],
    projectId ? { remember: `agents-v4:${projectId}`, stored: true } : undefined,
    runsAgain(projectId ?? undefined),
  )
  const agents = useMemo(() => {
    const whole = read.open !== null ? read.agents.find(agent => agent.id === read.open) : undefined
    if (whole) opened.set(`${projectId}:${whole.id}`, ownOf(whole))
    // Read with another run whole (the run just opened, the list read before): its row says what this page read of it last.
    const own = open !== null && read.open !== open ? opened.get(`${projectId}:${open}`) : undefined
    return own ? read.agents.map(agent => (agent.id === open ? withOwn(agent, own) : agent)) : read.agents
  }, [read, open, projectId])
  const naming = useNamesRuns()
  const started = starting === null ? undefined : agents.find(agent => agent.id === starting)
  const settingUp =
    projectId !== null && starting !== null && (started === undefined || (started.status === 'running' && started.branch === undefined) || awaitingName(started, naming))
  const waited = settingUp && starting
  useEffect(() => waitFor(waited), [waited, waitFor])
  // A fresh `state` is what lets the shell tell a session that is gone from one it has not read yet
  // (#784): a bookmarked link must not flash "gone" while the first read is still out, nor while
  // only an earlier visit's list is shown.
  return { agents, reload, state }
}

/** What only a run's own page reads of it. */
function ownOf({ intent, resumeCommand, options }: AgentMeta): OwnPart {
  return { ...(intent !== undefined ? { intent } : {}), ...(resumeCommand !== undefined ? { resumeCommand } : {}), ...(options !== undefined ? { options } : {}) }
}

/** A run's row with what its own page last read of it. */
function withOwn({ intent: _intent, resumeCommand: _resume, options: _options, ...agent }: AgentMeta, own: OwnPart): AgentMeta {
  return { ...agent, ...own }
}

/** Stable initial for the cross-project recents poll, so it does not churn on every render. */
const NO_RECENTS: Recents = { limit: 0, agents: [] }

/** The pooled runs as read, and how many of the last prompted were asked for. */
interface Recents {
  limit: number
  agents: RecentAgent[]
}

/**
 * Every project's runs, pooled for the sidebar when all projects show (#shared-shell): read only
 * while `shown`, since a picked project's own agents carry its rail. Every ten seconds, but a run
 * just started (`started`) is read every second until its row and its name are in, as a project's
 * own list reads it: the name is the first thing a person waits on. Only for a run just started:
 * one that never shows in that list is not read for again each time the list is shown. The `limit`
 * last prompted are read, every one at work or waiting on an answer, and the `kept` ones, by id (pinned, or their work waiting on the person); what was read stays while more are.
 * `reach`: how many of the last prompted are in; Infinity once every one is.
 */
export function useRecentAgents(shown: boolean, started: { id: string | null; projectId: string | null; at: number }, limit: number, kept: readonly string[]): { recentAgents: RecentAgent[]; reach: number; reload: () => Promise<void>; state: ReadState } {
  const [pace, waitFor] = useStartPace(1000, useRunsPace(10_000))
  const { value: read, reload, state } = usePolled<Recents>(shown ? () => onRecentAgents(limit, [...kept]).then(agents => ({ limit, agents })) : null, NO_RECENTS, pace, [shown, limit, kept.join()], { remember: 'recent-agents-v4', stored: true }, runsAgain(undefined))
  const recentAgents = read.agents
  const naming = useNamesRuns()
  const row = started.id === null ? undefined : recentAgents.find(recent => recent.agent.id === started.id && recent.projectId === started.projectId)
  const waited = shown && started.id !== null && Date.now() - started.at < STARTING_AT_MOST_MS && (row === undefined || awaitingName(row.agent, naming))
  useEffect(() => waitFor(waited ? started.at : false), [waited, started.at, waitFor])
  return { recentAgents, reach: recentAgents.length < read.limit ? Infinity : read.limit, reload, state }
}
