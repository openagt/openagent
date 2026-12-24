import { execFile } from 'node:child_process'
import { realpath } from 'node:fs/promises'
import { join } from 'node:path'
import type { GitRunner } from '@openagt/hooks'
import { checkoutRoot, errorMessage, nodeGitRunner } from './git.js'
import { sessionFolder } from './sessions.js'
import { agentBranchName } from './branch-names.js'
import { addSessionRepos, foundCopies } from './session-folder.js'

/**
 * A project the person has, which a session may bring in itself (Auto): its name, as the person
 * knows it, and its folder on this computer.
 */
export interface SessionProject {
  name: string
  dir: string
}

/** The agent's environment: the projects its session may bring in, as a JSON list of {@link SessionProject}. */
export const PROJECTS_ENV = 'OPENAGENT_PROJECTS'

/** The agent's environment: its session's id, whose folder `add` copies a project into. */
export const SESSION_ENV = 'OPENAGENT_SESSION'

/** The projects an environment hands the agent: none for anything that is not such a list. */
export function projectsOf(env: Readonly<Record<string, string | undefined>>): SessionProject[] {
  const list = ((): unknown => {
    try {
      return JSON.parse(env[PROJECTS_ENV] ?? '')
    } catch {
      return undefined
    }
  })()
  if (!Array.isArray(list)) return []
  return list.flatMap(one => (one && typeof one === 'object' && typeof one.name === 'string' && typeof one.dir === 'string' ? [{ name: one.name as string, dir: one.dir as string }] : []))
}

/**
 * The agent's environment: what makes a copy `add` makes ready, as a JSON list of command lines,
 * each a list of its words: a module's run step adds its own (github points the copy's pushes at
 * the account's fork, as it does a project's checkout). Each runs in the new copy, in the agent's
 * environment, before `add` answers: the copy is ready before the agent does anything in it.
 */
export const COPY_READY_ENV = 'OPENAGENT_COPY_READY'

/** The command lines an environment makes a new copy ready with ({@link COPY_READY_ENV}): none for anything that is not such a list. */
export function copyReadyCommands(env: Readonly<Record<string, string | undefined>>): string[][] {
  const list = ((): unknown => {
    try {
      return JSON.parse(env[COPY_READY_ENV] ?? '')
    } catch {
      return undefined
    }
  })()
  return Array.isArray(list) ? list.filter((line): line is string[] => Array.isArray(line) && line.length > 0 && line.every(word => typeof word === 'string')) : []
}

/** What a command that makes a copy ready said: its answer (JSON, as OpenAgent's commands print, else its words), or why it failed. */
export type CopyReady = { said: unknown } | { failed: string }

/** Run each command line in `copy`, one after the other, with this process's environment: what each said. */
export async function readyCopy(copy: string, commands: readonly string[][], run: (line: readonly string[], cwd: string) => Promise<string> = runLine): Promise<CopyReady[]> {
  const said: CopyReady[] = []
  for (const line of commands) {
    try {
      const out = (await run(line, copy)).trim()
      said.push({ said: parsedOr(out) })
    } catch (err) {
      said.push({ failed: errorMessage(err) })
    }
  }
  return said
}

function parsedOr(out: string): unknown {
  try {
    return JSON.parse(out)
  } catch {
    return out
  }
}

/** One command line, its output; one that fails says why, by its last line of error. */
function runLine(line: readonly string[], cwd: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(line[0]!, line.slice(1), { cwd, timeout: READY_TIMEOUT_MS }, (err, stdout, stderr) => {
      if (!err) return resolve(String(stdout))
      reject(new Error(String(stderr).trim().split('\n').at(-1) || err.message))
    })
  })
}

/** How long a command that makes a copy ready may take: one that asks GitHub for a fork takes seconds. */
const READY_TIMEOUT_MS = 120_000

/** What `add` comes to: the copy of the project in the session's folder, made now or already there; or why none. */
export type AddOutcome =
  | { ok: true; project: string; copy: string; branch: string; existing: boolean }
  | { ok: false; reason: 'no-session' }
  | { ok: false; reason: 'unknown-project'; project: string; projects: string[] }

/**
 * Bring the project named `name` into the session `id`: a copy of its folder in the session's folder,
 * made as a repo ticked in Context is ({@link addSessionRepos}). The name is the person's, matched
 * without regard to case; a project the session has a copy of already is answered as it is.
 */
export async function addProject(home: string, id: string | undefined, projects: readonly SessionProject[], name: string, git: GitRunner = nodeGitRunner()): Promise<AddOutcome> {
  if (id === undefined || id === '') return { ok: false, reason: 'no-session' }
  const wanted = name.trim().toLowerCase()
  const project = projects.find(one => one.name.toLowerCase() === wanted)
  if (!project) return { ok: false, reason: 'unknown-project', project: name, projects: projects.map(one => one.name) }
  const branch = agentBranchName(id)
  const have = await foundCopies(home, id, [], git)
  // The project's folder, however a copy of it spelt it: the copy it has already is answered.
  const real = (path: string): Promise<string> => realpath(path).catch(() => path)
  const root = await real(await checkoutRoot(project.dir, git))
  const there = (await Promise.all(have.map(async repo => ((await real(repo.from)) === root ? repo : undefined)))).find(repo => repo !== undefined)
  if (there) return { ok: true, project: project.name, copy: join(sessionFolder(home, id), there.name), branch, existing: true }
  const { repos } = await addSessionRepos(home, id, have, [project.dir], git)
  return { ok: true, project: project.name, copy: join(sessionFolder(home, id), repos[repos.length - 1]!.name), branch, existing: false }
}

/** The line a refusal of `add` says. */
export function addRefusalLine(outcome: Extract<AddOutcome, { ok: false }>): string {
  if (outcome.reason === 'no-session') return `add runs in a session OpenAgent started: ${SESSION_ENV} names none`
  return outcome.projects.length === 0 ? `no project named ${outcome.project}: this session was handed none` : `no project named ${outcome.project}; the projects are ${outcome.projects.join(', ')}`
}

/** What a session that may bring in the person's projects is told of them with its first prompt (Auto): the ones `add` brings in, never a limit on the repositories it works on (#2673). */
export function projectsLine(names: readonly string[]): string {
  return `Projects you can bring in: ${names.join(', ')}. If the work needs one of them and you cannot tell which, ask the person, with the projects as the choices. To work on one, run \`branches add "<name>"\`: it copies the project into this session's folder and prints where. They are not the only repositories you may work on: one that is none of them, clone into this session's folder and work there.`
}
