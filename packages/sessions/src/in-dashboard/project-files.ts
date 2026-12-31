import { nodeGitRunner, type GitRunner } from '@openagt/git'

/**
 * List every file git sees in the repo at `cwd`: tracked + untracked, honoring
 * .gitignore. Uses `git ls-files -z --cached --others --exclude-standard` (the
 * same approach Vike uses), less the ones deleted on disk, which git lists until that is committed.
 * Returns repo-relative paths, deduped and sorted.
 * Forgiving: a non-repo / missing git / any failure yields `[]`, never throws.
 */
export async function projectFiles(cwd: string, git: GitRunner = nodeGitRunner()): Promise<string[]> {
  try {
    const [out, deleted] = await Promise.all([git(['ls-files', '-z', '--cached', '--others', '--exclude-standard'], cwd), git(['ls-files', '-z', '--deleted'], cwd)])
    const files = new Set<string>()
    for (const entry of out.split('\0')) {
      const trimmed = entry.trim()
      if (trimmed) files.add(trimmed)
    }
    for (const entry of deleted.split('\0')) files.delete(entry.trim())
    return [...files].sort()
  } catch {
    return []
  }
}
