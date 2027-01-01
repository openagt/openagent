import type { DriverReadiness } from '@openagt/agent-driver'
import { MODULE_NAME } from '@openagt/plugins'
import { PROFILES } from '../profiles-setting.js'
import type { ProfileOptions } from '../profiles.js'
import type { SessionOptions } from '../session-options.js'
import { profileOptions } from '../profile-options.js'
import type { LocalSessions } from '../engine/host.js'
import { worksInFolder, type WorksIn } from '../folder/branches-options.js'
import { originUrl, repositoryAddress } from '@openagt/git'
import type { RpcComputerHost, RpcHost } from '@openagt/ui/rpc'
import { isPublishPick, pickWhere, publishLevelOf, type PublishPick } from './publish-levels.js'
import { worksInOf, type WorkPlace } from './works-in.js'

// A session a person starts from the dashboard: what it starts with where nothing is picked, where it
// would work, what stands in its way, and the start itself, on the picks made for it. How it runs is
// `engine/host.ts`'s.

/** What a session is started with: its prompt, and the picks made for it. A pick left out is its profile's, else the session's own default. */
export interface SessionStart {
  prompt: string
  /**
   * The session's options as the controls under the message box picked them (`composer.control`): one
   * slice per module, each read by its module's steps, which refuse a slice that is not what they
   * take. What is picked here goes over the picks below.
   */
  options?: SessionOptions
  /** The images the prompt goes with, by the names they were kept under: the agent looks at them with it. */
  images?: string[]
  /** The files the prompt goes with, by the names they were kept under: the agent is told where each is. */
  files?: string[]
  /** "When it finishes": how far the session takes its work when its agent finishes. Left out, its profile's, else `commit`. One the project is not offered is held to the furthest the project goes with no pull request. */
  publish?: PublishPick
  /**
   * The session's name, as whoever starts it knows it already (a ticket's Start work: the ticket's
   * title): it goes by it, and no small model is asked for one. Left out, it is named the usual way.
   */
  title?: string
}

/** What a start came to: the id of the session it began, or why there is none. */
export type SessionStarted = { ok: true; sessionId: string } | { ok: false; error: string }

/** What is read of the call that starts a session: its project, the settings, and whose it is on a computer shared by a team. */
type StartHost = Pick<RpcHost, 'project' | 'settings' | 'caller'>

/**
 * Start a session in the call's project, or with none, on the picks made for it. Where they pick no
 * level it is the one of the profile it is on (#3072). It works in the project's own folder, or on a
 * branch of its own, as that level says (`works-in.ts`): in the folder it is given no level; on a
 * branch of its own, with none picked anywhere, it commits its work and pushes nothing. How far the
 * project lets a pick go is `engine/host.ts`'s to say. With no project the level is for the session's
 * copies of repos.
 */
export async function startSession(sessions: Pick<LocalSessions, 'start'>, host: StartHost, start: SessionStart): Promise<SessionStarted> {
  const { options, images = [], files = [], publish, title } = start
  const prompt = typeof start.prompt === 'string' ? start.prompt.trim() : ''
  // The images and the files are taken by their names, or refused, by the sessions themselves.
  if (prompt === '' && images.length + files.length === 0) return { ok: false, error: 'a prompt, an image or a file is required' }
  if (options !== undefined && !isSessionOptions(options)) return { ok: false, error: 'The session options are one object per module.' }
  if (title !== undefined && (typeof title !== 'string' || title.trim() === '')) return { ok: false, error: 'A session is named in words.' }
  const project = await host.project()
  const picked = isPublishPick(publish) ? publish : (await profileStart(host, options?.profiles?.profile)).publish
  const place = (project ? await worksInOf(options ?? {}, picked, host) : undefined)?.place ?? 'branch'
  try {
    const { id } = await sessions.start({
      ...(project ? { project } : {}),
      prompt,
      ...(images.length > 0 ? { images } : {}),
      ...(files.length > 0 ? { files } : {}),
      ...(title !== undefined ? { title: Promise.resolve(title.trim()) } : {}),
      options: startOptions(options ?? {}, pickWhere(picked, place), place, host),
    })
    return { ok: true, sessionId: id }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

/**
 * A start's picks as the session's options: one slice per module that acts on them (#2394), with the
 * level and the place the start decided. Who the session is for is the signed-in caller's, never a
 * page's word: on a computer shared by a team, their logins and the shared ones are the ones it takes.
 */
function startOptions(picked: SessionOptions, pick: PublishPick, place: WorksIn, { caller }: Pick<RpcHost, 'caller'>): SessionOptions {
  const { caller: _said, 'git-branches': branches, ...others } = picked
  // The place is named only for a session in the project's folder: one told nothing gets a branch of its own.
  const { worksIn: _place, ...onBranch } = branches ?? {}
  const own = place === 'folder' ? { ...onBranch, worksIn: place } : onBranch
  const publish = publishLevelOf(pick)
  return {
    ...(publish !== undefined ? { publish } : {}),
    ...others,
    ...(Object.keys(own).length > 0 ? { 'git-branches': own } : {}),
    ...(caller ? { caller } : {}),
  }
}

/**
 * Whether `value` reads as a session's options: an object of the modules' slices, each an object,
 * beside the pick every session has, a word: how far it takes its work. What a slice holds is its
 * module's to check: its steps refuse what they do not take.
 */
export function isSessionOptions(value: unknown): value is SessionOptions {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  return Object.entries(value).every(([key, slice]) =>
    key === 'publish' ? typeof slice === 'string' : MODULE_NAME.test(key) && typeof slice === 'object' && slice !== null && !Array.isArray(slice),
  )
}

/** What a session on the profile `id` starts with, Default where none is named: on a computer shared by a team, off the profiles of whoever asks. */
export async function profileStart({ settings }: Pick<RpcComputerHost, 'settings'>, id: string | undefined): Promise<ProfileOptions> {
  return profileOptions(await settings.get(PROFILES), id)
}

/** Where a session on these picks would work, and how many others are at work in the project's folder now. */
export interface StartPlace extends WorkPlace {
  /** How many other sessions are at work in the project's folder now; absent for none. */
  others?: number
}

/**
 * Where a session these picks start would work, as the start decides it (`works-in.ts`): `null` where
 * there is nothing to say of it, a session with no project, or on a computer shared by a team.
 */
export async function startPlace(sessions: Pick<LocalSessions, 'list'>, host: StartHost, { options, publish }: { options?: SessionOptions; publish?: PublishPick }): Promise<StartPlace | null> {
  const project = await host.project()
  if (!project) return null
  const [place, listed] = await Promise.all([
    worksInOf(isSessionOptions(options) ? options : {}, isPublishPick(publish) ? publish : undefined, host),
    sessions.list(project).catch(() => []),
  ])
  const others = listed.filter(session => session.status === 'working' && worksInFolder(session.options)).length
  return place ? { ...place, ...(others > 0 ? { others } : {}) } : null
}

/**
 * What would stop a session in the call's project before it spends a checkout, said in the launcher
 * before the start, given the launcher's picks for it. A missing CLI or a signed-out one is a problem
 * the session itself would refuse on; a warning is said and blocks nothing. A check that fails is said
 * as a warning: it is a broken check, not a reason to stop.
 */
export async function startCheck(sessions: Pick<LocalSessions, 'check'>, host: Pick<RpcHost, 'project'>, { options }: { options?: SessionOptions }): Promise<Pick<DriverReadiness, 'problems' | 'warnings' | 'fix'>> {
  const project = await host.project()
  try {
    // Asked as the launcher opens and at each change of its picks: a start is near, on these picks, and what that session will want first may be readied.
    const { problems, warnings, fix } = await sessions.check({ ...(project ? { project } : {}), options: isSessionOptions(options) ? options : {} })
    return { problems, warnings, ...(fix ? { fix } : {}) }
  } catch (err) {
    return { problems: [], warnings: [err instanceof Error ? err.message : String(err)] }
  }
}

/** Where a project's sessions can publish their work. */
export interface ProjectRemote {
  /** Whether its repository has an `origin` remote, the one every push and pull request goes to; without one nothing can be published, so "When it finishes" stops at the commit. */
  remote: boolean
  /** The address its repository was cloned from (`git.example.com/acme/shop`): its host is the git host a session pushes to, as the account it picks there. */
  address?: string
}

/** Where the sessions of the project at `dir` can publish their work. A remote under another name than `origin` counts as none. */
export async function projectRemote(dir: string): Promise<ProjectRemote> {
  const [origin, address] = await Promise.all([originUrl(dir), repositoryAddress(dir)])
  return { remote: origin !== undefined, ...(address ? { address } : {}) }
}
