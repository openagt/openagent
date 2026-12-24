import { NO_PROJECT, personSaid, useModuleHost, usePeople, usePerson, useProjectLabel, useWaiting, type ListedSession, type ModuleHostPerson, type WaitingItem } from '@openagt/ui/module'

// What the sidebar's Log and the Logs page both say of a session, read once for the two: both list
// the sessions the shell read (`useSessions`), each in its own drawing.

/** What a session is known by in a list: a run's id alone may be in two projects. */
export const sessionKey = (projectId: string, agentId: string): string => `${projectId}:${agentId}`

/**
 * What waits on the person for each session, by {@link sessionKey}: the Overview's "Waiting on
 * human" item of it, in whose words its row says it waits. Every project's: a row is of any.
 */
export function useNeeds(): ReadonlyMap<string, WaitingItem> {
  // Newest last, so a session that waits on two things is said by its newest.
  return new Map([...useWaiting().all.items].reverse().flatMap(item => (item.scope === 'run' && item.run !== undefined ? [[sessionKey(item.projectId, item.run), item] as const] : [])))
}

/** How much of a session's work still waits before it leaves this machine, which its "Waiting on human" item says beside its words: "2 files", "1 commit". */
export function leftOf(need: WaitingItem | undefined): string | undefined {
  return need?.mark === 'changes' || need?.mark === 'branch' ? need.detail : undefined
}

/** The projects a session is of, by the names the dashboard shows: its own, or, for one with no project, those it has a copy of. */
export function useProjectsOf(): (session: ListedSession) => { id: string; label: string }[] {
  const label = useProjectLabel()
  return ({ projectId, projectName, agent }) => (projectId === NO_PROJECT ? (agent.under ?? []).map(({ id, name }) => ({ id, label: label(id, name) })) : [{ id: projectId, label: label(projectId, projectName) }])
}

/** Whose session it is, as its mark draws them. */
export interface SessionPerson {
  /** Their account at a project's git host, when it said: their picture. */
  account?: ModuleHostPerson
  /** Their name, for their mark's letters: the person's own, for their own sessions. */
  name?: string
  /** Their picture: the git host's, else the person's own, for their own sessions. */
  picture?: string
  /** Who their mark says it is. */
  said: string
}

/**
 * Whose each session is. Each one's person is asked of its project's git host. A session with no
 * project has none of its own: the projects it has a copy of are asked instead (a teammate's
 * session on a shared machine). With no copy of one either, they are who a project's host said they
 * are, on another row of the list, so one person has one picture down the list. Between two projects
 * nothing is carried over: a project's host may know another person by the address. Your own
 * sessions are marked as the sidebar's foot marks you: by your own name, not your email, and with no
 * git host to ask, your own picture. A session the scheduler started is nobody's.
 */
export function useSessionPeople(sessions: readonly ListedSession[], remember: string): (session: ListedSession) => SessionPerson | undefined {
  const host = useModuleHost()
  const { person: me } = usePerson()
  const personOf = ({ agent }: ListedSession) => (agent.scheduled === undefined ? agent.person : undefined)
  const askedIn = ({ projectId, agent }: ListedSession) => (projectId === NO_PROJECT ? (agent.under ?? []).map(project => project.id) : [projectId])
  const accountIn = usePeople(
    sessions.flatMap(session => askedIn(session).map(projectId => ({ projectId, person: personOf(session) }))),
    host.people,
    remember,
  )
  const asked = (session: ListedSession, person: string) => askedIn(session).reduce<ModuleHostPerson | undefined>((found, projectId) => found ?? accountIn(projectId, person), undefined)
  const elsewhere = new Map<string, ModuleHostPerson>()
  for (const session of sessions) {
    const person = personOf(session)
    const account = person ? asked(session, person) : undefined
    if (account && !elsewhere.has(person!.toLowerCase())) elsewhere.set(person!.toLowerCase(), account)
  }
  return session => {
    const person = personOf(session)
    if (!person) return undefined
    const account = asked(session, person) ?? (session.projectId === NO_PROJECT ? elsewhere.get(person.toLowerCase()) : undefined)
    const own = me?.email !== undefined && person.toLowerCase() === me.email ? me : undefined
    const picture = account?.avatar ?? own?.avatar
    return { said: personSaid(person, account), ...(account ? { account } : {}), ...(own ? { name: own.name } : {}), ...(picture !== undefined ? { picture } : {}) }
  }
}
