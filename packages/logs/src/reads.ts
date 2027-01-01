import { inRepo } from '@openagt/command'
import { openData, dataScopeAt } from '@openagt/local-data'
import { sessionsRootOf } from '@openagt/sessions/folder'
import type { GitRunner } from '@openagt/git'
import { ELSEWHERE_DIR, SESSIONS_DIR, newestFirst, findEntry, readCard, sessionEntries, type ListedSession, type RecordsReader, type SessionEntry } from '@openagt/sessions'
import { peopleOf, readCommitLines, type PersonActivity } from './people.js'

// The reads the command prints and the package's own pages show, from wherever they are read: a
// project, or the sessions with no project (the sessions home).

/**
 * Where a read finds the sessions: the records it goes through, the sessions' directory in them, and the
 * directory of the sessions of elsewhere that had a copy of the project (`ELSEWHERE_DIR`): the sessions
 * with no project among them are listed here; another project's session is that project's, listed there.
 */
export interface SessionsAt {
  reader: RecordsReader
  dir: string
  copies: string
}

/** A session as the list gives it: with `noProject`, a session with no project that had a copy of this one. */
export type ListedSessionHere = ListedSession & { noProject?: true }

/** The records a read goes through, from a project or the sessions home; from anywhere else, a refusal. */
export async function records(cwd: string, git: GitRunner): Promise<SessionsAt> {
  await inRepo(() => sessionsRootOf(cwd, git))
  return { reader: await openData(await dataScopeAt(cwd, git)), dir: SESSIONS_DIR, copies: ELSEWHERE_DIR }
}

/**
 * The sessions, newest first and no more than `limit`, each with the person it is kept under, and the
 * sessions with no project that had a copy of the project among them, each marked so; with a
 * `branch`, only the sessions on it. The cards past the cap are never read.
 */
export async function newestSessions({ reader, dir, copies }: SessionsAt, limit: number, branch?: string): Promise<ListedSessionHere[]> {
  // A session with no project has no branch here: none is on one.
  const own = (await sessionEntries(reader, dir)).map(session => ({ ...session, at: dir }))
  const copied = branch === undefined ? (await sessionEntries(reader, copies)).map(session => ({ ...session, at: copies })) : []
  const cards: ListedSessionHere[] = []
  for (const session of newestFirst([...own, ...copied])) {
    if (cards.length >= limit) break
    const card = await readCard(reader, session.at, session)
    if (!card || (branch !== undefined && card.branch !== branch) || (session.at === copies && card.projectDir !== undefined)) continue
    cards.push({ ...card, person: session.person, ...(session.at === copies ? { noProject: true as const } : {}) })
  }
  return cards
}

/** One session with where it is kept: among the project's own, else among the sessions with no project that had a copy of it. */
export async function sessionAt({ reader, dir, copies }: SessionsAt, id: string): Promise<{ at: string; session: SessionEntry; noProject: boolean } | undefined> {
  const own = await findEntry(reader, dir, id)
  if (own) return { at: dir, session: own, noProject: false }
  const copy = await findEntry(reader, copies, id)
  if (!copy || (await readCard(reader, copies, copy))?.projectDir !== undefined) return undefined
  return { at: copies, session: copy, noProject: true }
}

/**
 * Who works in the project at `cwd`: each person who started sessions since `since` or committed to its
 * main branch, the one git commits as here marked as them.
 */
export async function peopleAt(cwd: string, since: number, git: GitRunner): Promise<PersonActivity[]> {
  const [email, name] = await Promise.all(['user.email', 'user.name'].map(async key => (await git(['config', key], cwd).catch(() => '')).trim()))
  const me = email ? { email, ...(name ? { name } : {}) } : undefined
  // The main branch's commits, newest first: the default branch as origin names it, else what is checked out.
  const main = (await git(['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], cwd).catch(() => '')).trim() || 'HEAD'
  const commits = readCommitLines(await git(['log', main, '-n', '5000', '--format=%ae%x09%an%x09%at'], cwd).catch(() => ''))
  const { reader, dir } = await records(cwd, git)
  return peopleOf(reader, dir, since, me, commits)
}
