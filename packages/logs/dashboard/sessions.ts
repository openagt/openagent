import { useEffect, useMemo, useState } from 'react'
import { NO_PROJECT, personName, rpcClient, sessionsAgain, useModuleHost, usePerson, usePolled, useProjectLabel, useProjects, useSessionsAt, useWaiting, type ModuleHost, type ModuleHostPerson, type ReadState, type UiJumpResult, type WaitingItem } from '@openagt/ui/module'
import { personSaid, usePeople } from './use-people.js'
import { sessionLabel, sessionCell, sessionState, useNamesSessions, awaitingName, usePinnedSessions } from '@openagt/sessions/parts'
import type { ListedSession, SessionsAsked, SessionsRead } from '../src/sessions.js'

// What the sidebar's Log and the Logs page both say of a session, and the read of the sessions each
// of them lists, each in its own drawing.

export type { ListedSession, SessionRow } from '../src/sessions.js'

type Server = typeof import('../src/server.js')

/** The sessions as read, and how many of the last prompted were asked for. */
interface Listed extends SessionsRead {
  limit: number
}

const NONE: Listed = { limit: 0, sessions: [], whole: false }

/** How often a list is read while nothing tells of a change: slowly, and each second while a session just started, or its name, is waited for. */
const EVERY_MS = 10_000
const WAITED_EVERY_MS = 1_000

/** What the server says of more than one project, asked in the first of `places` that has this module on. */
export async function askAnywhere<T>(places: readonly string[], ask: (place: string) => Promise<T>): Promise<T> {
  let refused: unknown
  for (const place of places) {
    try {
      return await ask(place)
    } catch (err) {
      refused = err
    }
  }
  throw refused
}

/**
 * The sessions of the project picked, or everywhere: the `count` last prompted, with those at work,
 * those that wait on the person, the pinned ones and the one on the page over that, less the ones deleted on this page.
 * What was read stays while more are. `reach`: how many of the last prompted are in; Infinity once
 * no older one is left. `list` names the list: the two lists, one page showing both, each keep their own read.
 */
export function useSessionList(list: string, count: number): { sessions: readonly ListedSession[]; state: ReadState; reach: number } {
  const host = useModuleHost()
  const { projectId, open, starting, gone } = useSessionsAt()
  const projects = useProjects().map(project => project.id)
  const pins = usePinnedSessions()
  const waiting = useWaiting().all.items
  // The session on the page, once a read of the list did not have it: an old one is listed while it is open.
  const [opened, setOpened] = useState<string>()
  // In one order, whatever the items' own: the list is read anew only when another session waits.
  const kept = useMemo(() => [...new Set([...pins, ...(opened !== undefined ? [opened] : []), ...waiting.flatMap(item => (item.scope === 'session' && item.session !== undefined ? [item.session] : []))])].sort(), [pins, waiting, opened])
  const limit = count + pins.length
  const asked = { limit, kept }
  const [waited, setWaited] = useState(false)
  const { value: read, state, reload } = usePolled<Listed>(
    () => (projectId === null ? askAnywhere([NO_PROJECT, ...projects], place => rpcClient<Server>(host).sessions(place, { ...asked, everywhere: true })) : rpcClient<Server>(host).sessions(projectId, asked)).then(answer => ({ limit, ...answer })),
    NONE,
    waited ? WAITED_EVERY_MS : EVERY_MS,
    [projectId, limit, kept.join(), projectId === null ? projects.join() : ''],
    { remember: `logs:${list}-v1:${projectId ?? ''}`, stored: true },
    sessionsAgain(projectId ?? undefined),
  )
  // A session just started, or deleted, is read for at once.
  const changed = `${starting?.sessionId ?? ''}:${gone.size}`
  useEffect(() => void (changed !== ':0' && reload()), [changed]) // eslint-disable-line react-hooks/exhaustive-deps
  const sessions = useMemo(() => (gone.size === 0 ? read.sessions : read.sessions.filter(({ session }) => !gone.has(session.id))), [read, gone])
  const unlisted = open !== null && open.sessionId !== starting?.sessionId && state === 'fresh' && !sessions.some(({ session }) => session.id === open.sessionId) ? open.sessionId : undefined
  useEffect(() => void (unlisted !== undefined && setOpened(unlisted)), [unlisted])
  const naming = useNamesSessions()
  const due = (starting !== null && !sessions.some(({ session }) => session.id === starting.sessionId)) || sessions.some(({ session }) => awaitingName(session, naming))
  useEffect(() => setWaited(due), [due])
  return { sessions, state, reach: read.whole ? Infinity : read.limit }
}

/**
 * Every session of the projects `projectIds`, as the search finds and says them (`jump.places`):
 * found by its name, its branch, its pull request and any word of its prompt.
 */
export async function sessionsToFind(host: ModuleHost, projectIds: readonly string[]): Promise<UiJumpResult[]> {
  // Asked in any place that has this module on: the server reads them all in one call.
  const [place] = projectIds
  if (place === undefined) return []
  const found = await rpcClient<Server>(host).found(place, { projects: [...projectIds] })
  return found.map(({ id, projectId, under, status, startedAt, title, prompt, branch, backgroundSince, saving, pr }) => {
    const { state, word } = sessionState({ status, backgroundSince, saving, prs: pr ? [pr] : [] })
    const number = pr && `#${pr.number}`
    return {
      name: sessionLabel({ id, startedAt, ...(title !== undefined ? { title } : {}), ...(prompt !== undefined ? { intent: prompt } : {}), ...(branch !== undefined ? { branch } : {}) }),
      also: [branch, number, pr?.title, prompt].filter(text => text !== undefined),
      projectId,
      ...(under !== undefined ? { under } : {}),
      opens: { session: id },
      state: { mark: sessionCell(state), word },
      ...(number !== undefined ? { note: number } : {}),
      date: { label: 'Started', at: startedAt },
      facts: [...(branch !== undefined ? [{ label: 'Branch', text: branch, code: true as const }] : []), ...(number !== undefined ? [{ label: 'Pull request', text: [number, pr?.title].filter(Boolean).join(' · ') }] : [])],
      ...(prompt !== undefined ? { text: { heading: 'Asked', body: prompt } } : {}),
    }
  })
}

/** What a session is known by in a list: a session's id alone may be in two projects. */
export const sessionKey = (projectId: string, sessionId: string): string => `${projectId}:${sessionId}`

/**
 * What waits on the person for each session, by {@link sessionKey}: the Overview's "Waiting on
 * human" item of it, in whose words its row says it waits. Every project's: a row is of any.
 */
export function useNeeds(): ReadonlyMap<string, WaitingItem> {
  // Newest last, so a session that waits on two things is said by its newest.
  return new Map([...useWaiting().all.items].reverse().flatMap(item => (item.scope === 'session' && item.session !== undefined ? [[sessionKey(item.projectId, item.session), item] as const] : [])))
}

/** How much of a session's work still waits before it leaves this computer, which its "Waiting on human" item says beside its words: "2 files", "1 commit". */
export function leftOf(need: WaitingItem | undefined): string | undefined {
  return need?.mark === 'changes' || need?.mark === 'branch' ? need.detail : undefined
}

/** The projects a session is of, by the names the dashboard shows: its own, or, for one with no project, those it has a copy of. */
export function useProjectsOf(): (session: ListedSession) => { id: string; label: string }[] {
  const label = useProjectLabel()
  return ({ projectId, projectName, session }) => (projectId === NO_PROJECT ? (session.under ?? []).map(({ id, name }) => ({ id, label: label(id, name) })) : [{ id: projectId, label: label(projectId, projectName) }])
}

/** Whose session it is, as its mark draws them. */
export interface SessionPerson {
  /** Their account at a project's git host, when it said: their picture. */
  account?: ModuleHostPerson
  /** Their name, for their mark's letters: the person's own, for their own sessions; as the team knows them, for one an agent's account started. */
  name?: string
  /** Their picture: the git host's, else the person's own, for their own sessions. */
  picture?: string
  /** Who their mark says it is. */
  said: string
}

/**
 * Whose each session is. Each one's person is asked of its project's git host. A session with no
 * project has none of its own: the projects it has a copy of are asked instead (a teammate's
 * session on a shared computer). With no copy of one either, they are who a project's host said they
 * are, on another row of the list, so one person has one picture down the list. Between two projects
 * nothing is carried over: a project's host may know another person by the address. Your own
 * sessions are marked as the sidebar's foot marks you: by your own name, not your email, and with no
 * git host to ask, your own picture. A session the scheduler started is nobody's; one an agent's
 * account started is said by its person's name and that account.
 */
export function useSessionPeople(sessions: readonly ListedSession[], remember: string): (session: ListedSession) => SessionPerson | undefined {
  const host = useModuleHost()
  const projects = useProjects().map(project => project.id)
  const { person: me } = usePerson()
  const personOf = ({ session }: ListedSession) => (session.scheduled === undefined ? session.person : undefined)
  const askedIn = ({ projectId, session }: ListedSession) => (projectId === NO_PROJECT ? (session.under ?? []).map(project => project.id) : [projectId])
  const accountIn = usePeople(
    sessions.flatMap(listed => askedIn(listed).map(projectId => ({ projectId, person: personOf(listed) }))),
    (project, emails) => askAnywhere([NO_PROJECT, ...projects], place => rpcClient<Server>(host).people(place, { project, emails })),
    remember,
  )
  const asked = (listed: ListedSession, person: string) => askedIn(listed).reduce<ModuleHostPerson | undefined>((found, projectId) => found ?? accountIn(projectId, person), undefined)
  const elsewhere = new Map<string, ModuleHostPerson>()
  for (const listed of sessions) {
    const person = personOf(listed)
    const account = person ? asked(listed, person) : undefined
    if (account && !elsewhere.has(person!.toLowerCase())) elsewhere.set(person!.toLowerCase(), account)
  }
  return listed => {
    const person = personOf(listed)
    if (!person) return undefined
    const account = asked(listed, person) ?? (listed.projectId === NO_PROJECT ? elsewhere.get(person.toLowerCase()) : undefined)
    const own = me?.email !== undefined && person.toLowerCase() === me.email ? me : undefined
    const picture = account?.avatar ?? own?.avatar
    const { startedBy, personName: teamName } = listed.session
    const name = own?.name ?? teamName
    const said = startedBy !== undefined ? `${personName(person, name)} · started by ${startedBy}` : personSaid(person, account)
    return { said, ...(account ? { account } : {}), ...(name !== undefined ? { name } : {}), ...(picture !== undefined ? { picture } : {}) }
  }
}
