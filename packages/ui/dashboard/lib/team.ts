import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { UNREACHABLE_SAID } from './rpc.js'
import type { SignInCode, SignInWait, TeamState } from '../../src/team/team-gate.js'

export type { SignInCode, SignInWait, TeamState } from '../../src/team/team-gate.js'
export type { TeamMember, TeamPerson } from '@openagt/team'
export type { TeammateAccount } from '../../src/plugin.js'

// Team mode, as the page sees it (src/team/team-gate.ts): read once before the dashboard is drawn
// (main.tsx), so a browser not signed in gets the sign-in and nothing else, and read again where
// the team is changed (Settings › Team).

const TEAM_PREFIX = '/_team'

/** What `/_team/me` says; off when it cannot be read (an older OpenAgent, a network down: the dashboard says that itself). */
export async function readTeamState(): Promise<TeamState> {
  try {
    const res = await fetch(`${TEAM_PREFIX}/me`, { cache: 'no-store' })
    if (!res.ok) return { on: false }
    return (await res.json()) as TeamState
  } catch {
    return { on: false }
  }
}

async function isSignedIn(): Promise<boolean> {
  const team = await readTeamState()
  return team.on && team.person !== undefined
}

/** A change of the team's, or a step of signing in: what the server answers, or `{ error }`. */
export async function teamCall<T>(path: string, body: Record<string, unknown> = {}): Promise<T | { error: string }> {
  try {
    const res = await fetch(`${TEAM_PREFIX}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    const answer = (await res.json().catch(() => ({ error: `OpenAgent answered ${res.status}` }))) as T | { error: string }
    return answer
  } catch {
    return { error: UNREACHABLE_SAID }
  }
}

export const startSignIn = (turnOn: boolean) => teamCall<SignInCode>('/sign-in', { turnOn })
export const waitSignIn = (id: string) => teamCall<SignInWait>('/sign-in/wait', { id })

/** Sign this browser out, and show the sign-in. */
export async function signOut(): Promise<void> {
  await teamCall('/sign-out')
  location.reload()
}

/** The state read before the page was drawn, and a way to read it again. */
export const TeamContext = createContext<{ team: TeamState; reload: () => Promise<void> }>({ team: { on: false }, reload: async () => {} })

export function useTeam() {
  return useContext(TeamContext)
}

/** The value {@link TeamContext} holds: `first`, then whatever a reload read. */
export function useTeamState(first: TeamState) {
  const [team, setTeam] = useState(first)
  const reload = useCallback(async () => setTeam(await readTeamState()), [])
  return { team, reload }
}

/**
 * A call refused for want of a sign-in (401): this browser was signed out (removed from the team,
 * Team mode turned on elsewhere). The page is drawn again from the start, which shows the sign-in.
 * Only a page drawn as the dashboard does it: the sign-in's own page asks nothing it could be refused.
 */
let drawnSignedIn = false
export function setDrawnSignedIn(value: boolean): void {
  drawnSignedIn = value
}
export function signedOutByServer(): void {
  if (!drawnSignedIn) return
  drawnSignedIn = false
  location.reload()
}

/** A code this browser waits on. */
interface WaitedCode extends SignInCode {
  turnOn: boolean
  /** When it runs out (ms). */
  ends: number
}

/** localStorage key of the {@link WaitedCode}: approved on GitHub, it signs in whichever page of this browser asks next, one loaded anew too (#3206). */
const WAITED_CODE_KEY = 'openagent:sign-in-code'

function keptCode(turnOn: boolean): WaitedCode | undefined {
  try {
    const kept = JSON.parse(localStorage.getItem(WAITED_CODE_KEY) ?? 'null') as WaitedCode | null
    return kept && kept.turnOn === turnOn && kept.ends > Date.now() ? kept : undefined
  } catch {
    return undefined
  }
}

function keepCode(code: WaitedCode | undefined): void {
  try {
    if (code) localStorage.setItem(WAITED_CODE_KEY, JSON.stringify(code))
    else localStorage.removeItem(WAITED_CODE_KEY)
  } catch {
    // A browser that keeps nothing still has it for this page's life.
  }
}

/** Follow a code to its end: GitHub's answer, asked at the interval it set, until it ends or `cancel`. */
export function useSignIn(turnOn: boolean, onDone: () => void) {
  const [code, setCodeState] = useState(() => keptCode(turnOn))
  const setCode = useCallback((next: WaitedCode | undefined) => {
    keepCode(next)
    setCodeState(next)
  }, [])
  const [asking, setAsking] = useState(false)
  /** The last wait failed (OpenAgent restarts, GitHub is down a moment), and is made again. */
  const [retrying, setRetrying] = useState(false)
  const [end, setEnd] = useState<{ kind: 'error'; words: string } | { kind: 'not-member'; login: string; owners: string[] } | undefined>()
  // The page draws again while it waits (its reads go on): the asking follows the code alone, and a
  // new `onDone` each drawing must not start it again, or the answer GitHub gave the first asking is lost.
  const done = useRef(onDone)
  done.current = onDone
  const start = useCallback(async () => {
    setAsking(true)
    setEnd(undefined)
    setCode(undefined)
    const answer = await startSignIn(turnOn)
    setAsking(false)
    if ('error' in answer) setEnd({ kind: 'error', words: answer.error })
    else setCode({ ...answer, turnOn, ends: Date.now() + answer.expiresIn * 1000 })
  }, [turnOn, setCode])
  useEffect(() => {
    if (!code) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const ask = async (interval: number) => {
      timer = setTimeout(async () => {
        const answer = await waitSignIn(code.id)
        if (stopped) return
        // A wait that failed says nothing of the code: GitHub's yes may be there already, so it is asked again.
        const failed = 'error' in answer
        setRetrying(failed)
        if (failed && Date.now() < code.ends) return void ask(code.interval)
        if (!failed && answer.state === 'pending') return void ask(answer.interval)
        // Gone, as another tab of this browser signed in with it.
        const elsewhere = !failed && answer.state === 'ended' && (await isSignedIn())
        if (stopped) return
        setCode(undefined)
        if (failed) return setEnd({ kind: 'error', words: answer.error })
        if (answer.state === 'done' || elsewhere) return done.current()
        if (answer.state === 'not-member') return setEnd({ kind: 'not-member', login: answer.login, owners: answer.owners })
        setEnd({ kind: 'error', words: answer.reason })
      }, interval * 1000)
    }
    // At once: a code kept from an earlier page may be approved already. The server asks GitHub no sooner than it allows.
    void ask(0)
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [code, setCode])
  const cancel = useCallback(() => {
    // The server stops waiting on it too.
    if (code) void teamCall('/sign-in/cancel', { id: code.id })
    setCode(undefined)
    setEnd(undefined)
  }, [code, setCode])
  return { code, asking, retrying, end, start, cancel }
}
