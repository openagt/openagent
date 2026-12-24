import { randomUUID } from 'node:crypto'
import { appendFile, mkdir, readdir, rm, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { FILE_MAX, FILES_MAX, PART_MAX } from './limits.js'

// Where a report's pictures and videos wait on this computer between the page and `gh`: a folder
// per report, filled a part at a time (a request to the dashboard carries a few megabytes at most),
// handed to `gh issue create --attach`, then removed. One that was never posted is swept a day later.
// They are pictures of a person's dashboard: kept in the plugin's own folder, which only the user
// OpenAgent runs as reads, never in the temp folder every user of the computer shares.

/**
 * This plugin's own folder on this computer: `$XDG_CONFIG_HOME/openagent-report-bug` when that is set,
 * else `~/.openagent-report-bug`, beside OpenAgent's other files. Never synced.
 */
export function reportBugDir(env: NodeJS.ProcessEnv = process.env): string {
  return env['XDG_CONFIG_HOME'] ? join(env['XDG_CONFIG_HOME'], 'openagent-report-bug') : join(env['HOME'] ?? homedir(), '.openagent-report-bug')
}

/** Where the reports are staged, a folder each: in the plugin's own folder. */
export function stagedRoot(env: NodeJS.ProcessEnv = process.env): string {
  return join(reportBugDir(env), 'staged')
}

/** How long a folder that was never posted is kept. */
const KEPT_MS = 24 * 60 * 60 * 1000

/** The kinds of file a report attaches, by their type: the extension each is kept under, and what it is called. */
const KINDS: Record<string, { extension: string; word: 'picture' | 'video' }> = {
  'image/png': { extension: 'png', word: 'picture' },
  'video/mp4': { extension: 'mp4', word: 'video' },
  'video/webm': { extension: 'webm', word: 'video' },
}

const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const FILE = /^(picture|video)-\d+\.(png|mp4|webm)$/

/** Whether `value` is the id of a report, as {@link begun} makes them: never a path. */
export function isReportId(value: unknown): value is string {
  return typeof value === 'string' && ID.test(value)
}

/** The folder of report `id` under `root`. */
export function folderOf(root: string, id: string): string {
  return join(root, id)
}

/** A new report's id, its folder made, the folders of reports never posted swept first. */
export async function begun(root: string, now: number): Promise<string> {
  await swept(root, now)
  const id = randomUUID()
  // The folders above it too, made here the first time: the user's alone.
  await mkdir(folderOf(root, id), { recursive: true, mode: 0o700 })
  return id
}

/** Remove the folders under `root` older than a day: reports whose Post never came. */
export async function swept(root: string, now: number): Promise<void> {
  for (const name of await readdir(root).catch(() => [])) {
    if (!isReportId(name)) continue
    const made = await stat(join(root, name)).then(found => found.mtimeMs, () => undefined)
    if (made !== undefined && now - made > KEPT_MS) await rm(join(root, name), { recursive: true, force: true })
  }
}

/** The files staged for report `id`, in the order they were sent. */
export async function staged(root: string, id: string): Promise<string[]> {
  const names = (await readdir(folderOf(root, id)).catch(() => [])).filter(name => FILE.test(name))
  return names.sort((a, b) => Number(/\d+/.exec(a)![0]) - Number(/\d+/.exec(b)![0]))
}

/**
 * Keep one part of a file of report `id`: the first part of a new file of `type`, or the next part
 * of `file`. Answers the file's name. Refused, in words for the person, for a report that was not
 * begun, a kind of file a report does not attach, and a file or a report larger than GitHub takes.
 */
export async function keepPart(root: string, id: string, part: { type?: unknown; file?: unknown; data: Buffer }): Promise<string> {
  const folder = folderOf(root, id)
  if (!(await stat(folder).then(found => found.isDirectory(), () => false))) throw new Error('That report is not being sent any more: post it again.')
  if (part.data.length === 0 || part.data.length > PART_MAX) throw new Error('A part of a file is at most 3 MB.')
  const files = await staged(root, id)
  let file: string
  if (part.file === undefined) {
    const kind = typeof part.type === 'string' ? KINDS[part.type] : undefined
    if (!kind) throw new Error('A report attaches PNG pictures, and MP4 or WebM videos.')
    if (files.length >= FILES_MAX) throw new Error(`A report holds at most ${FILES_MAX} pictures and videos.`)
    file = `${kind.word}-${files.length + 1}.${kind.extension}`
  } else {
    if (typeof part.file !== 'string' || !files.includes(part.file)) throw new Error('That file is not of this report.')
    file = part.file
  }
  const size = part.file === undefined ? 0 : (await stat(join(folder, file))).size
  if (size + part.data.length > FILE_MAX) throw new Error('GitHub takes pictures and videos of at most 10 MB each.')
  await appendFile(join(folder, file), part.data, { mode: 0o600 })
  return file
}

/** Remove the folder of report `id`: it was posted, or could not be. */
export async function removed(root: string, id: string): Promise<void> {
  await rm(folderOf(root, id), { recursive: true, force: true })
}
