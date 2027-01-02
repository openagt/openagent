import type { IncomingMessage, ServerResponse } from 'node:http'
import type { TLSSocket } from 'node:tls'
import { randomBytes } from 'node:crypto'
import { isExpectedHost, isJsonRequest, isSameOriginRequest } from '../dashboard/rpc-serve.js'
import type { GitHubSignIn } from './github-sign-in.js'
import type { App } from '../app.js'
import { computerName } from '../computer-name.js'
import { anyOwner, mayEnter, ownersOf, sameLogin, teammateOf, type Team, type TeamCaller, type TeamMember, type TeamPerson } from '@openagt/team'
import { hashKey, newKey, peopleSignedIn, personOfKey, SESSION_DAYS, signedIn, type TeamStore } from './team-file.js'

// Team mode's door (team-file.ts): with it on, what the dashboard knows (its calls, a session's screen,
// a module's route) answers only a browser signed in as an owner or one of the people they added,
// or a program of this computer's that shows the file's key. The page's own files are no secret
// and are served to all: a browser not signed in gets the page, and the page asks `/_team/me` first,
// and shows the sign-in instead of the dashboard. The sign-in and the team's own changes are here,
// at `/_team/*`, where each change knows who asks: an owner alone adds or removes people and makes them
// owners, and the first owner alone, who turned it on, turns it off. Someone removed takes the accounts they
// added with them (#3467): no session may go on as someone who is gone.

export const TEAM_PREFIX = '/_team'
export const SESSION_COOKIE = 'openagent-session'

/** What the page reads first: off, or on and who you are there (none: sign in). */
export type TeamState =
  | { on: false }
  | {
      on: true
      /** This computer's name: what the sign-in says it is for. */
      name: string
      /** Every owner, the first owner first. */
      owners: TeamPerson[]
      /** Who this browser is signed in as. */
      person?: TeamPerson
      /** Whether they are an owner, who changes how the computer is kept. */
      owner?: true
      /** Whether they are the first owner, who alone turns Team mode off. */
      first?: true
      /** The people added, the owners among them but the first: told to those signed in. */
      members?: TeamMember[]
    }

/** What a code asked for is, as the page shows it. */
export interface SignInCode {
  id: string
  userCode: string
  verificationUri: string
  expiresIn: number
  interval: number
}

/** What a wait says. */
export type SignInWait =
  | { state: 'pending'; interval: number }
  | { state: 'ended'; reason: string }
  | { state: 'not-member'; login: string; owners: string[] }
  | { state: 'done'; person: TeamPerson }

/** Whether a request may reach what the dashboard knows, and who it is for. */
export type Admission = { admitted: false } | { admitted: true; caller?: TeamCaller }

export interface TeamGate {
  /** Whether `req` may reach what the dashboard knows: Team mode off (no caller), a browser signed in, or this computer's key (the first owner). */
  admits(req: IncomingMessage): Promise<Admission>
  /** Answer a request at {@link TEAM_PREFIX} or below. */
  handle(req: IncomingMessage, res: ServerResponse, pathname: string): Promise<void>
}

/** A code asked for and not yet settled. */
interface Pending {
  /** GitHub's word for it. */
  deviceCode: string
  interval: number
  /** Not asked GitHub again before then (ms). */
  next: number
  ends: number
  /** Asked for to turn Team mode on: whoever signs in is its first owner. */
  turnOn: boolean
  /** What GitHub gave once it said yes, which it gives once: kept until it has said who they are. */
  token?: string
}

/** A GitHub username as GitHub allows one. */
const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/

export function teamGate(store: TeamStore, github: GitHubSignIn, app: Pick<App, 'teammateAccounts' | 'teammateRemoved'>, now: () => number = Date.now): TeamGate {
  const pending = new Map<string, Pending>()

  const keyOf = (req: IncomingMessage): string | undefined => cookieOf(req, SESSION_COOKIE)
  const personOf = (team: Team, req: IncomingMessage): TeamPerson | undefined => {
    const key = keyOf(req)
    return key === undefined ? undefined : personOfKey(team, key, new Date(now()))
  }
  const local = (team: Team, req: IncomingMessage): boolean => {
    const header = req.headers.authorization
    return team.localKey !== undefined && header === `Bearer ${team.localKey}`
  }
  /** Who `req` is for, on a team; a program of this computer's is its first owner's. */
  const callerOf = (team: Team, req: IncomingMessage): TeamCaller | undefined => {
    const person = local(team, req) ? team.owner : personOf(team, req)
    return person && teammateOf(team, person.login)
  }

  const admits = async (req: IncomingMessage): Promise<Admission> => {
    const team = await store.read()
    if (!team.on || !team.owner) return { admitted: true }
    const caller = callerOf(team, req)
    return caller ? { admitted: true, caller } : { admitted: false }
  }

  /** A code no longer waited for. */
  const forget = (id: string): void => {
    pending.delete(id)
  }

  const state = async (req: IncomingMessage): Promise<TeamState> => {
    const team = await store.read()
    if (!team.on || !team.owner) return { on: false }
    const person = local(team, req) ? team.owner : personOf(team, req)
    const caller = callerOf(team, req)
    return {
      on: true,
      name: computerName(),
      owners: ownersOf(team),
      ...(person ? { person, members: team.members } : {}),
      ...(caller?.owner ? { owner: true as const } : {}),
      ...(caller?.first ? { first: true as const } : {}),
    }
  }

  const startSignIn = async (body: Record<string, unknown>): Promise<SignInCode | { error: string }> => {
    const team = await store.read()
    const turnOn = body.turnOn === true && !team.on
    if (!team.on && !turnOn) return { error: 'Team mode is off, so there is no need to sign in. Reload the page.' }
    for (const [id, p] of pending) if (p.ends <= now()) forget(id)
    const id = randomBytes(16).toString('hex')
    const code = await github.start()
    pending.set(id, { deviceCode: code.deviceCode, interval: code.interval, next: now() + code.interval * 1000, ends: now() + code.expiresIn * 1000, turnOn })
    return { id, userCode: code.userCode, verificationUri: code.verificationUri, expiresIn: code.expiresIn, interval: code.interval }
  }

  const wait = async (body: Record<string, unknown>, req: IncomingMessage, res: ServerResponse): Promise<SignInWait> => {
    const id = typeof body.id === 'string' ? body.id : ''
    const p = pending.get(id)
    if (!p || p.ends <= now()) {
      forget(id)
      return { state: 'ended', reason: 'The code expired. Sign in again.' }
    }
    // Asked again before GitHub allows: told to wait, GitHub not asked.
    if (now() < p.next) return { state: 'pending', interval: p.interval }
    // Set before GitHub answers: another tab waiting on the same code does not ask it beside this one.
    p.next = now() + p.interval * 1000
    if (p.token === undefined) {
      const poll = await github.poll(p.deviceCode)
      if (poll.state === 'pending' || poll.state === 'slow-down') {
        if (poll.state === 'slow-down') p.interval = poll.interval
        p.next = now() + p.interval * 1000
        return { state: 'pending', interval: p.interval }
      }
      if (poll.state === 'ended') {
        forget(id)
        return { state: 'ended', reason: poll.reason }
      }
      p.token = poll.token
    }
    const person = await github.who(p.token)
    // Answered once: a second wait on the same code finds it gone, as does one cancelled meanwhile.
    if (!pending.delete(id)) return { state: 'ended', reason: 'The code expired. Sign in again.' }
    const key = newKey()
    let refused: { login: string; owners: string[] } | undefined
    const team = await store.change(team => {
      if (!team.on && p.turnOn)
        return signedIn(
          {
            on: true,
            owner: person,
            members: team.members.filter(m => !sameLogin(m.login, person.login)),
            sessions: [],
            localKey: newKey(),
          },
          person,
          hashKey(key),
          new Date(now()),
        )
      if (!team.on || !mayEnter(team, person.login)) {
        refused = { login: person.login, owners: ownersOf(team).map(owner => owner.login) }
        return team
      }
      return signedIn(team, person, hashKey(key), new Date(now()))
    })
    if (refused) return { state: 'not-member', ...refused }
    res.setHeader('set-cookie', sessionCookie(req, key, SESSION_DAYS * 24 * 60 * 60))
    return { state: 'done', person }
  }

  const signOut = async (req: IncomingMessage, res: ServerResponse): Promise<{ ok: true }> => {
    const key = keyOf(req)
    if (key !== undefined) {
      const hash = hashKey(key)
      await store.change(team => ({ ...team, sessions: team.sessions.filter(s => s.hash !== hash) }))
    }
    res.setHeader('set-cookie', sessionCookie(req, '', 0))
    return { ok: true }
  }

  const addMember = async (body: Record<string, unknown>): Promise<{ ok: true } | { error: string }> => {
    const login = typeof body.login === 'string' ? body.login.trim().replace(/^@/, '') : ''
    if (!LOGIN.test(login)) return { error: `"${login}" is not a valid GitHub username.` }
    let known = false
    await store.change(team => {
      known = mayEnter(team, login)
      return known ? team : { ...team, members: [...team.members, { login, added: new Date(now()).toISOString() }] }
    })
    return known ? { error: `@${login} is on the team already.` } : { ok: true }
  }

  /** Why nobody changes `login`'s row: the first owner's stays as it is while Team mode is on. */
  const firstRefused = (team: Team, login: string): { error: string } | undefined =>
    team.owner && sameLogin(team.owner.login, login) ? { error: `@${team.owner.login} turned Team mode on, so they always stay an owner.` } : undefined

  const removeMember = async (body: Record<string, unknown>): Promise<{ ok: true } | { error: string }> => {
    const login = typeof body.login === 'string' ? body.login : ''
    let refused: { error: string } | undefined
    await store.change(team => {
      refused = firstRefused(team, login)
      if (refused) return team
      return {
        ...team,
        members: team.members.filter(m => !sameLogin(m.login, login)),
        // Signed out at once, on every browser.
        sessions: team.sessions.filter(s => !sameLogin(s.login, login)),
      }
    })
    if (refused) return refused
    // They are out already: what fails here is tried again by removing them again, or in Settings › Accounts.
    const failed = await app.teammateRemoved(login)
    return failed.length > 0 ? { error: `@${login} is off the team, but not every account they added could be deleted: ${failed.join(' ')}` } : { ok: true }
  }

  /** Make a teammate an owner, or a member again. */
  const setRole = async (body: Record<string, unknown>): Promise<{ ok: true } | { error: string }> => {
    const login = typeof body.login === 'string' ? body.login : ''
    if (typeof body.owner !== 'boolean') return { error: 'Say whether they are an owner.' }
    const owner = body.owner
    let refused: { error: string } | undefined
    await store.change(team => {
      refused = firstRefused(team, login) ?? (mayEnter(team, login) ? undefined : { error: `@${login} is not on the team.` })
      if (refused) return team
      return {
        ...team,
        members: team.members.map(m => {
          if (!sameLogin(m.login, login)) return m
          const { owner: _was, ...member } = m
          return owner ? { ...member, owner: true as const } : member
        }),
      }
    })
    return refused ?? { ok: true }
  }

  const turnOff = async (): Promise<{ ok: true }> => {
    // Everyone is kept, each owner an owner, for when it is on again; nobody stays signed in, and the
    // first owner is whoever turns it on next.
    await store.change(team => ({
      on: false,
      members: [...(team.owner ? [{ login: team.owner.login, added: new Date(now()).toISOString(), owner: true as const, person: team.owner }] : []), ...team.members],
      sessions: [],
    }))
    return { ok: true }
  }

  const handle = async (req: IncomingMessage, res: ServerResponse, pathname: string): Promise<void> => {
    const path = pathname.slice(TEAM_PREFIX.length)
    if (!isExpectedHost(req)) return send(res, 403, { error: 'forbidden' })
    if (req.method === 'GET' && path === '/me') return send(res, 200, await state(req))
    if (req.method !== 'POST') return send(res, 404, { error: 'not found' })
    // A change is a page's of this dashboard's own: the RPC mount's guards.
    if (!isSameOriginRequest(req) || !isJsonRequest(req)) return send(res, 403, { error: 'forbidden' })
    const body = await readJson(req)
    try {
      if (path === '/sign-in') return send(res, 200, await startSignIn(body))
      if (path === '/sign-in/wait') return send(res, 200, await wait(body, req, res))
      if (path === '/sign-in/cancel') {
        forget(typeof body.id === 'string' ? body.id : '')
        return send(res, 200, { ok: true })
      }
      if (path === '/sign-out') return send(res, 200, await signOut(req, res))
      const team = await store.read()
      const caller = team.on ? callerOf(team, req) : undefined
      if (!caller?.owner) return send(res, 403, { error: `Only ${anyOwner(ownersOf(team).map(owner => owner.login))} can change the team.` })
      if (path === '/members/add') return send(res, 200, await addMember(body))
      if (path === '/members/accounts') return send(res, 200, { accounts: await app.teammateAccounts(typeof body.login === 'string' ? body.login : '') })
      if (path === '/members/remove') return send(res, 200, await removeMember(body))
      if (path === '/members/role') return send(res, 200, await setRole(body))
      if (path === '/off') return caller.first ? send(res, 200, await turnOff()) : send(res, 403, { error: `Only ${anyOwner(caller.owners.slice(0, 1))} can turn Team mode off.` })
      return send(res, 404, { error: 'not found' })
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err)
      console.log(`[openagent] ${pathname} failed: ${error}`)
      return send(res, 502, { error })
    }
  }

  return { admits, handle }
}

/**
 * Whom a page may be opened by now, each as their calls are made for: with Team mode on, the first owner
 * and everyone with a browser signed in; with it off, the one person of the computer, who is no caller.
 */
export async function pageCallers(store: TeamStore, now: () => number = Date.now): Promise<(TeamCaller | undefined)[]> {
  const team = await store.read()
  if (!team.on) return [undefined]
  return peopleSignedIn(team, new Date(now())).map(person => teammateOf(team, person.login))
}

/** The session's cookie: the browser's alone (no script reads it), sent on this site's own pages, on HTTPS only when it came over HTTPS. */
function sessionCookie(req: IncomingMessage, key: string, maxAge: number): string {
  const secure = (req.socket as TLSSocket).encrypted === true
  return `${SESSION_COOKIE}=${key}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`
}

/** One cookie's value from a request. */
export function cookieOf(req: IncomingMessage, name: string): string | undefined {
  const header = req.headers.cookie
  if (!header) return undefined
  for (const part of header.split(';')) {
    const at = part.indexOf('=')
    if (at === -1) continue
    if (part.slice(0, at).trim() === name) return part.slice(at + 1).trim() || undefined
  }
  return undefined
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  let size = 0
  const chunks: Buffer[] = []
  for await (const chunk of req) {
    size += (chunk as Buffer).length
    if (size > 16 * 1024) return {}
    chunks.push(chunk as Buffer)
  }
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as unknown
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(body))
}
