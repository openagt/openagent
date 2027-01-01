import { homedir } from 'node:os'
import { noreplyEmail, readTeam, teamPath, type TeamCaller } from '@openagt/team'
import { nodeGitRunner } from '@openagt/git'

/**
 * The humans behind an agent's commits (#2941): the account the session works as makes them (#2601),
 * and each person who prompted it to is named in a `Co-authored-by:` line. The agent writes the
 * lines, as it alone knows whose words a commit acts on; it is told how, with the line of the
 * person its session is for. Not a git hook: git takes its hooks from one folder, so one of
 * OpenAgent's would switch off the project's own.
 */

/** A person as git names one. */
export interface GitPerson {
  name: string
  email: string
}

/** Prints the line of anyone on GitHub, by the address GitHub links a commit to its person with. */
const ANYONE = `gh api users/<login> --jq '"Co-authored-by: \\(.name // .login) <\\(.id)+\\(.login)@users.noreply.github.com>"'`

/** Whom a session may name without asking GitHub. */
export interface SessionPerson {
  /** Who they are to the session, as the agent is told it. */
  who: string
  as: GitPerson
}

/** What the agent is told, `person` being the one whose line is known. */
export function coAuthorsLine(person: SessionPerson | undefined): string {
  return [
    "End each commit message with a `Co-authored-by:` line for each human who prompted you to make that commit, beside the line you add for yourself: whoever wrote the message here, or the comment on GitHub, that the commit acts on. Each human once; nobody who asked only for other commits, and never an agent's account.",
    ...(person !== undefined ? [`For ${person.who}: \`Co-authored-by: ${person.as.name} <${person.as.email}>\`.`] : []),
    `For anyone${person !== undefined ? ' else' : ''}, by their GitHub username: \`${ANYONE}\`.`,
  ].join(' ')
}

/**
 * The person whose line the session knows: on a computer shared by a team, whom it was started for, but
 * for a guest, whose number at GitHub is not known; on a computer of one person, that person, as git
 * names them in `dir`. A shared computer's own git names nobody who prompted anything.
 */
export async function personOfSession(caller: TeamCaller | undefined, dir: string, shared: () => Promise<boolean> = teamIsOn): Promise<SessionPerson | undefined> {
  if (caller) return caller.id !== undefined ? { who: `@${caller.login}, whom this session was started for`, as: { name: caller.name ?? caller.login, email: noreplyEmail(caller) } } : undefined
  if (await shared()) return undefined
  const as = await ownIdentity(dir)
  return as && { who: 'the person at this computer', as }
}

/** What the agent of a session in `dir` for `caller` is told of naming the humans: only a session that commits as an account of OpenAgent's; any other's commits are the person's own. */
export async function humansLine(caller: TeamCaller | undefined, dir: string = homedir()): Promise<string> {
  return coAuthorsLine(await personOfSession(caller, dir))
}

const teamIsOn = async (): Promise<boolean> => (await readTeam(teamPath(process.env))).on

/** The person's own name and email in `dir`, by their own settings: without what the process's environment adds, an account's name on commits among them. */
async function ownIdentity(dir: string): Promise<GitPerson | undefined> {
  const git = nodeGitRunner({ GIT_CONFIG_COUNT: '0' })
  const [name, email] = await Promise.all(['user.name', 'user.email'].map(async key => (await git(['config', key], dir).catch(() => '')).trim()))
  return name && email ? { name, email } : undefined
}
