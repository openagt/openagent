import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { gitBlob, nodeGitRunner } from '@openagt/git-branches'
import type { GitRunner } from '@openagt/hooks'
import { DESIGN_FILE, DESIGNS_DIR, DesignError, isBoardFile, isDesignFolder, MAX_BOARD_BYTES, parseDesign, type DesignRead } from './design.js'

// The designs of one place: a folder on disk (the project's, a session's checkout), or a commit
// git has (a session's branch once its checkout is gone). Each is read the same way, so the page,
// the pane and the command see the same designs.

/** What the designs are read through: the files under `designs/` of one place. */
export interface DesignFiles {
  /** The names in a folder under the repository; none when there is no such folder. */
  list(dir: string): Promise<string[]>
  /** One file's text; none when there is no such file, or it weighs more than a board may. */
  read(path: string): Promise<string | undefined>
  /** A mark that changes when the file does; none when there is no such file. */
  stamp(path: string): Promise<string | undefined>
}

/** The files of a folder on disk: a checkout's, or the project's own. */
export function diskFiles(root: string): DesignFiles {
  return {
    list: dir => readdir(join(root, dir)).catch((): string[] => []),
    read: async path => {
      const file = join(root, path)
      const size = await stat(file).then(s => (s.isFile() ? s.size : undefined)).catch(() => undefined)
      if (size === undefined || size > MAX_BOARD_BYTES) return undefined
      return readFile(file, 'utf8').catch(() => undefined)
    },
    stamp: path => stat(join(root, path)).then(s => (s.isFile() ? `${s.mtimeMs}:${s.size}` : undefined)).catch(() => undefined),
  }
}

/** The files of commit `ref` in the repository at `repo`, read through git: a session's branch. */
export function commitFiles(repo: string, ref: string, git: GitRunner = nodeGitRunner()): DesignFiles {
  // One listing of the commit's designs serves every question of the read: its names and their blobs.
  let listing: Promise<Map<string, { sha: string; size: number }>> | undefined
  const tree = () =>
    (listing ??= git(['ls-tree', '-r', '-l', '-z', ref, '--', `${DESIGNS_DIR}/`], repo)
      .catch(() => '')
      .then(out => {
        const files = new Map<string, { sha: string; size: number }>()
        for (const line of out.split('\0').filter(Boolean)) {
          const match = /^\d+ blob ([0-9a-f]+)\s+(\d+)\t(.+)$/.exec(line)
          if (match) files.set(match[3]!, { sha: match[1]!, size: Number(match[2]) })
        }
        return files
      }))
  return {
    list: async dir => {
      const prefix = `${dir.replace(/\/$/, '')}/`
      const names = new Set<string>()
      for (const path of (await tree()).keys()) if (path.startsWith(prefix)) names.add(path.slice(prefix.length).split('/')[0]!)
      return [...names]
    },
    read: async path => {
      const blob = (await tree()).get(path)
      if (!blob || blob.size > MAX_BOARD_BYTES) return undefined
      return (await gitBlob(blob.sha, repo).catch(() => undefined))?.toString('utf8')
    },
    stamp: async path => (await tree()).get(path)?.sha,
  }
}

/** One design's folder, read: its `design.json` and the boards written so far. */
export async function readDesign(files: DesignFiles, folder: string): Promise<DesignRead> {
  const dir = `${DESIGNS_DIR}/${folder}`
  const names = (await files.list(dir)).filter(isBoardFile).sort()
  const written: Record<string, string> = {}
  await Promise.all(
    names.map(async name => {
      const stamp = await files.stamp(`${dir}/${name}`)
      if (stamp !== undefined) written[name] = stamp
    }),
  )
  const json = await files.read(`${dir}/${DESIGN_FILE}`)
  if (json === undefined) return { folder, error: 'Its design.json is not written yet.', written }
  try {
    return { folder, design: parseDesign(json), written }
  } catch (err) {
    return { folder, error: err instanceof DesignError ? err.message : String(err), written }
  }
}

/** Every design of a place, the newest folder first: a folder's name starts with its date. */
export async function readDesigns(files: DesignFiles): Promise<DesignRead[]> {
  const folders = (await files.list(DESIGNS_DIR)).filter(isDesignFolder).sort().reverse()
  return Promise.all(folders.map(folder => readDesign(files, folder)))
}
