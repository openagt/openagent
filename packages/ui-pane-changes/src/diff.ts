import { createReadStream } from 'node:fs'
import { lstat, readlink } from 'node:fs/promises'
import { join } from 'node:path'
import { imageDataUrl, imageFileType } from '@openagt/ui/image-file'
import { gitBlob, nodeGitRunner, type GitRunner } from '@openagt/git'
import type { FileGitStatus } from './status.js'
import { cutToPreview, readConfinedFile, safeRepoPath } from '@openagt/ui/checkout-file'
import { CONTEXT_LINES } from './context-lines.js'

// One changed file's diff for the Changes pane (#816, #817). The list already says a file is new,
// modified or deleted; this says what actually changed, without leaving the dashboard for
// `git diff`. Read against whatever checkout the caller resolved, so a session's diff shows its
// worktree and not the project root (#815).
//
// The read takes a caller-supplied path, so the guard is here rather than at the call site:
// `safeRepoPath` (`@openagt/ui/checkout-file`) is the only way in, and every caller goes through it.

/** Enough unchanged lines around a change to show the whole file: what "Show more lines" asks for. */
export const WHOLE_FILE = 100_000

/** One file's diff, capped so the pane can render it. */
export interface FileDiff {
  /** The repo-relative path asked for. */
  path: string
  status: FileGitStatus
  /** Unified diff body, hunks only (git's `diff --git` / index preamble is dropped). */
  patch: string
  added: number
  removed: number
  /** The patch hit the preview cap and was cut. */
  truncated: boolean
  /** Nothing textual to show (git reports a binary change, or the file is not UTF-8 text). */
  binary: boolean
  /** The change made the file one to run (`chmod +x`), or no longer one. */
  executable?: boolean
  /** A folder with a repository of its own in it, which git does not look into. */
  repository?: boolean
  /** How many lines the file has now, so the pane knows whether lines are left under its last change; absent for a deleted file. */
  lines?: number
  /**
   * An image file as it was and as it is, each a `data:` address the pane draws it from: none
   * before for a new one, none after for a deleted one, and none for a side too large to send.
   * An SVG has its diff as well.
   */
  images?: { before?: string; after?: string }
}

/** How many lines a text has, a last line with no newline counted. */
const linesIn = (text: string) => (text === '' ? 0 : text.split('\n').length - (text.endsWith('\n') ? 1 : 0))

/** A file longer than this is no text to git (its `core.bigFileThreshold`), whatever it holds. */
const TEXT_MAX_BYTES = 512 * 1024 * 1024

const NEWLINE = 10

/**
 * How many lines a file of the checkout has, as git counts them: none in one that is no text (a NUL in it, or too long a
 * file), and one in a link, which is where it points, never what is there. Nothing for one that cannot be read.
 *
 * Read a piece at a time. The Changes list counts every new file, every few seconds: held whole, a log and a database left
 * in a session's folder took gigabytes of memory each time, and OpenAgent answered nobody meanwhile.
 */
async function linesOnDisk(cwd: string, path: string): Promise<{ lines: number; binary: boolean } | undefined> {
  const file = join(cwd, path)
  const found = await lstat(file).catch(() => undefined)
  if (found?.isSymbolicLink()) return { lines: 1, binary: false }
  if (!found?.isFile()) return undefined
  if (found.size > TEXT_MAX_BYTES) return { lines: 0, binary: true }
  let lines = 0
  let last = NEWLINE
  try {
    for await (const piece of createReadStream(file) as AsyncIterable<Buffer>) {
      if (piece.includes(0)) return { lines: 0, binary: true }
      for (let at = piece.indexOf(NEWLINE); at !== -1; at = piece.indexOf(NEWLINE, at + 1)) lines++
      last = piece[piece.length - 1]!
    }
  } catch {
    return undefined
  }
  return { lines: last === NEWLINE ? lines : lines + 1, binary: false }
}

/** One changed file in a session's Changes list (#817): what moved, and by how much. */
export interface FileChange {
  path: string
  status: FileGitStatus
  added: number
  removed: number
  /** No line counts: it is no text. */
  binary: boolean
}

/** Drop git's `diff --git` / `index` / `mode` preamble, keeping the `---`/`+++`/hunk body. */
function hunksOnly(patch: string): string {
  const lines = patch.split('\n')
  const start = lines.findIndex(line => line.startsWith('--- ') || line.startsWith('@@'))
  // Only the newline git ends with: a blank unchanged line is a single space, and it is a line.
  return (start === -1 ? [] : lines.slice(start)).join('\n').replace(/\n+$/, '')
}

/** Count the +/- lines of a unified patch, ignoring the `---`/`+++` file headers. */
function countChanges(patch: string): { added: number; removed: number } {
  let added = 0
  let removed = 0
  let inHunk = false
  for (const line of patch.split('\n')) {
    if (line.startsWith('@@')) {
      inHunk = true
      continue
    }
    // The file headers only ever precede the first hunk. Past it a line opening the same way is
    // content — a removed `---` separator reads `----`, a removed `-- comment` reads `--- comment`
    // — and skipping those undercounted the file's own stats.
    if (!inHunk && (line.startsWith('+++') || line.startsWith('---'))) continue
    if (line.startsWith('+')) added++
    else if (line.startsWith('-')) removed++
  }
  return { added, removed }
}

/** An untracked file has no blob to diff against, so render its contents as all-added. */
function asAllAdded(text: string): string {
  const lines = text.split('\n')
  if (lines[lines.length - 1] === '') lines.pop() // a trailing newline is not a line
  return lines.map(line => `+${line}`).join('\n')
}

/**
 * A diff in git's own words, whatever the person's git is set to: not their diff tool's
 * (`diff.external`), not the text a converter made of the file (`textconv`), whose line numbers are
 * not the file's, with no color codes in it (`color.diff=always`), and a submodule as its two
 * commits, not as their log (`diff.submodule=log`), which has no line of a diff.
 */
const PLAIN = ['--no-ext-diff', '--no-textconv', '--no-color', '--submodule=short'] as const

/** What git printed until it was stopped for printing too much: the start of a diff, more than is shown of one. Any other failure is thrown on. */
function untilStopped(err: unknown): string {
  const { code, stdout } = err as { code?: unknown; stdout?: unknown }
  if (code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' && typeof stdout === 'string') return stdout
  throw err
}

/** How a diff is read: between two commits rather than against the checkout, and with how many unchanged lines around each change. */
export interface DiffOptions {
  range?: { from: string; to: string }
  context?: number
}

/**
 * The diff for one changed file in the checkout at `cwd`, or, given a `range`, between two
 * commits of the repository at `cwd` (a session's committed change, `session.ts`).
 *
 * Tracked files diff against `HEAD`, not the index, so a change the agent staged still shows;
 * that also matches `git status --porcelain`, which is what dotted the file in the first place.
 * An untracked file is rendered as all-added from its contents, since `git diff --no-index`
 * exits non-zero on a difference and would read as a failure here.
 *
 * Returns null when the path is unsafe, unreadable, or has no diff to show.
 */
export async function readFileDiff(
  cwd: string,
  path: string,
  status: FileGitStatus,
  { range, context = CONTEXT_LINES }: DiffOptions = {},
  git: GitRunner = nodeGitRunner(),
): Promise<FileDiff | null> {
  if (!safeRepoPath(path)) return null

  if (!range && status === 'untracked') {
    // A link is where it points, as git has it: what is there is another file's, or a folder, or outside the checkout.
    const target = await readlink(join(cwd, path)).catch(() => undefined)
    if (target !== undefined) return { path, status, patch: asAllAdded(target), added: 1, removed: 0, truncated: false, binary: false }
    if (await lstat(join(cwd, path)).then(found => found.isDirectory(), () => false)) return { path, status, patch: '', added: 0, removed: 0, truncated: false, binary: false, repository: true }
    const raw = await readConfinedFile(cwd, path)
    const size = raw && (await linesOnDisk(cwd, path))
    if (!raw || !size) return null
    const after = imageDataUrl(path, raw)
    const images = imageFileType(path) !== undefined ? { images: after !== undefined ? { after } : {} } : {}
    if (size.binary) return { path, status, patch: '', added: 0, removed: 0, truncated: false, binary: true, ...images }
    const { body: patch, truncated } = cutToPreview(asAllAdded(raw.toString('utf8')))
    // Every line of an untracked file is an addition, so it is counted rather than parsed — and
    // counted over the whole file, not the cut preview: the Changes list reports the file's own
    // size, which a long new file used to report as exactly the preview limit.
    return { path, status, patch, added: size.lines, removed: 0, truncated, binary: false, ...images }
  }

  // The path as written, never a pattern: `[id].tsx` is a page's name in Next.js, and to git also every `i.tsx` and `d.tsx`.
  const only = ['--', `:(literal)${path}`]
  const read = (...between: string[]) => git(['diff', ...PLAIN, `--unified=${context}`, ...between, ...only], cwd).catch(untilStopped)
  // `HEAD` is missing in a repo with no commits yet; the working-tree diff is the honest answer
  // there rather than an error.
  const raw = range
    ? await read(range.from, range.to).catch(() => '')
    : await read('HEAD')
        .catch(() => read())
        .catch(() => '')
  if (!raw.trim()) return null
  const images = imageFileType(path) !== undefined ? { images: await imagesOf(cwd, path, status, range) } : {}
  if (/^Binary files /m.test(raw)) return { path, status, patch: '', added: 0, removed: 0, truncated: false, binary: true, ...images }

  // No hunk: an empty file, or one whose mode alone changed.
  const { body: patch, truncated } = cutToPreview(hunksOnly(raw))
  const mode = /^new mode 100(\d+)$/m.exec(raw)?.[1]
  // Of the file as it is now: the range's last commit's copy, or the one on disk.
  const lines = status === 'deleted' ? undefined : range ? await git(['show', `${range.to}:${path}`], cwd).then(linesIn, () => undefined) : (await linesOnDisk(cwd, path))?.lines
  return { path, status, patch, ...countChanges(patch), truncated, binary: false, ...(mode !== undefined ? { executable: mode === '755' } : {}), ...(lines !== undefined ? { lines } : {}), ...images }
}

/**
 * A changed image file as it was, in the commit the diff is measured from (`HEAD` for a change on
 * disk), and as it is, in the range's last commit or on disk; each side read as its bytes.
 */
async function imagesOf(cwd: string, path: string, status: FileGitStatus, range: DiffOptions['range']): Promise<NonNullable<FileDiff['images']>> {
  const shown = (bytes: Buffer | null | undefined) => (bytes ? imageDataUrl(path, bytes) : undefined)
  const [before, after] = await Promise.all([
    status === 'added' ? undefined : gitBlob(`${range?.from ?? 'HEAD'}:${path}`, cwd).then(shown, () => undefined),
    status === 'deleted' ? undefined : range ? gitBlob(`${range.to}:${path}`, cwd).then(shown, () => undefined) : readConfinedFile(cwd, path).then(shown),
  ])
  return { ...(before !== undefined ? { before } : {}), ...(after !== undefined ? { after } : {}) }
}

/** One `git diff --numstat` line, parsed. */
export interface NumstatEntry {
  path: string
  added: number
  removed: number
  binary: boolean
}

/** What asks git for its counts of each file (`git diff`), for {@link parseNumstat}: a rename as a file gone and one new, and each name as it is. */
export const NUMSTAT = ['--numstat', '--no-renames', '-z'] as const

/**
 * Parse `git diff --numstat -z` output: `added<TAB>removed<TAB>path`, with `-` for both counts
 * on a binary file. A path with a tab in it is joined back whole, not dropped.
 */
export function parseNumstat(out: string): NumstatEntry[] {
  const entries: NumstatEntry[] = []
  for (const line of out.split('\0')) {
    const [added, removed, ...rest] = line.split('\t')
    const path = rest.join('\t')
    if (!path || added === undefined || removed === undefined) continue
    const binary = added === '-' || removed === '-'
    entries.push({ path, added: binary ? 0 : Number(added) || 0, removed: binary ? 0 : Number(removed) || 0, binary })
  }
  return entries
}

/**
 * Every changed file in the checkout at `cwd`, with its line counts: the session's Changes list
 * (#817). One `git status` plus one `git diff --numstat`, not a diff per file, so a session that
 * touched forty files still costs two git calls.
 *
 * Untracked files have no numstat entry (they are not in the diff at all), so their added count
 * is their line count, read from disk. Sorted by path, so the list does not reshuffle as a live
 * session edits.
 */
export async function readFileChanges(
  cwd: string,
  statuses: Record<string, FileGitStatus>,
  git: GitRunner = nodeGitRunner(),
): Promise<FileChange[]> {
  const paths = Object.keys(statuses).filter(safeRepoPath)
  if (paths.length === 0) return []

  const numstat = await git(['diff', ...NUMSTAT, 'HEAD'], cwd)
    .catch(() => git(['diff', ...NUMSTAT], cwd))
    .catch(() => '')
  const counted = new Map(parseNumstat(numstat).map(entry => [entry.path, entry]))

  const changes = await Promise.all(
    paths.map(async (path): Promise<FileChange> => {
      const status = statuses[path]!
      const known = counted.get(path)
      if (known) return { ...known, status }
      if (status !== 'untracked') return { path, status, added: 0, removed: 0, binary: false }
      // An untracked file is not in any diff, so its whole content is the addition.
      const size = await linesOnDisk(cwd, path)
      return { path, status, added: size?.lines ?? 0, removed: 0, binary: size?.binary ?? false }
    }),
  )
  return changes.sort((a, b) => a.path.localeCompare(b.path))
}
