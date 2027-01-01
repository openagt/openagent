import { startOfId, readCard, sessionIdsOf, type RecordsReader } from '@openagt/sessions/record'

// Who works in a project: whoever started sessions there, as its records tell it (each session is kept
// under the person who started it, so the people are the records' own folders), and whoever
// committed to its main branch. For each, in the last days, their sessions (how many, what they cost,
// how many are going now) and their commits, when they last did either, and the name git knows
// them by. Only the sessions of those days are read: an id says when its session started, so the rest are
// passed over unread.

/** What a person did in the project, as `logs people` says it. */
export interface PersonActivity {
  /** Their email: the folder their sessions are kept in, and what their commits are signed with. */
  person: string
  /** The name their commits carry, when git knows one. */
  name?: string
  /** Sessions they started in the days asked for. */
  sessions: number
  /** Of those, how many are going now. */
  running: number
  /** Of those, how many wait on an answer to go on. */
  waiting: number
  /** What those sessions cost, in US dollars. */
  cost: number
  /** Commits of theirs on the main branch in those days. */
  commits: number
  /** When they last started a session or made a commit, ISO. */
  lastAt: string
  /** It is the person at this computer, by its git email. */
  you?: true
}

/** A commit of the main branch, as `git log --format=%ae%x09%an%x09%at` says it. */
export interface CommitLine {
  email: string
  name: string
  /** When, in ms. */
  at: number
}

/** The commit lines of `git log --format=%ae%x09%an%x09%at`, newest first; a line that does not read is skipped. */
export function readCommitLines(text: string): CommitLine[] {
  return text.split('\n').flatMap(line => {
    const [email, name, seconds] = line.split('\t')
    return email && name && seconds && /^\d+$/.test(seconds) ? [{ email, name, at: Number(seconds) * 1000 }] : []
  })
}

/** An address no person reads (a bot's, a tool's): its commits are no person's. */
const NO_PERSON = /noreply|no-reply|\[bot\]/i

/** GitHub's own address for a person's account, what a server's git signs with: it says no-reply, and is theirs. A bot's has `[bot]` in it. */
const PERSONS_OWN_ADDRESS = /^[^[\]]+@users\.noreply\.github\.com$/i

/** The busiest first: the most sessions and commits together, then the most lately active. */
function busiestFirst(a: PersonActivity, b: PersonActivity): number {
  return b.sessions + b.commits - (a.sessions + a.commits) || b.lastAt.localeCompare(a.lastAt)
}

/** A sum of US dollars, to the cent. */
function toCents(usd: number): number {
  return Math.round(usd * 100) / 100
}

/**
 * Each person who started sessions under `dir` or made commits among `commits`, the busiest first:
 * their sessions and commits since `since`, when they last did either, and their name from the commits;
 * the person at this computer, `me` by git's email, by git's name when no commit gives one.
 */
export async function peopleOf(reader: RecordsReader, dir: string, since: number, me: { email: string; name?: string } | undefined, commits: CommitLine[] = []): Promise<PersonActivity[]> {
  const byEmail = new Map<string, PersonActivity>()
  const isMe = (email: string): boolean => me !== undefined && email.toLowerCase() === me.email.toLowerCase()
  const entry = (email: string, at: number): PersonActivity => {
    const key = email.toLowerCase()
    let person = byEmail.get(key)
    if (!person) byEmail.set(key, (person = { person: email, sessions: 0, running: 0, waiting: 0, cost: 0, commits: 0, lastAt: new Date(at).toISOString(), ...(isMe(email) ? { you: true as const } : {}) }))
    if (new Date(at).toISOString() > person.lastAt) person.lastAt = new Date(at).toISOString()
    return person
  }
  for (const folder of await reader.list(dir)) {
    const ids = await sessionIdsOf(reader, dir, folder)
    if (ids.length === 0) continue
    const person = entry(folder, startOfId(ids[0]!))
    for (const id of ids) {
      if (!(startOfId(id) >= since)) break
      const card = await readCard(reader, dir, { person: folder, id })
      if (!card) continue
      person.sessions++
      if (card.status === 'running') person.running++
      if (card.status === 'waiting') person.waiting++
      person.cost += card.cost ?? 0
    }
    person.cost = toCents(person.cost)
  }
  // The commits, newest first: a person's name is the one their newest commit carries.
  for (const commit of commits) {
    if (NO_PERSON.test(commit.email) && !PERSONS_OWN_ADDRESS.test(commit.email)) continue
    const known = byEmail.get(commit.email.toLowerCase())
    if (commit.at < since && !known) continue
    const person = known ?? entry(commit.email, commit.at)
    person.name ??= commit.name
    if (commit.at >= since) {
      person.commits++
      if (new Date(commit.at).toISOString() > person.lastAt) person.lastAt = new Date(commit.at).toISOString()
    }
  }
  if (me?.name !== undefined) {
    const you = byEmail.get(me.email.toLowerCase())
    if (you) you.name ??= me.name
  }
  return [...byEmail.values()].sort(busiestFirst)
}
