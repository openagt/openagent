import { readFile, realpath, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { nodeGitRunner } from './git.js'
import type { GitRunner } from '@openagt/hooks'
import { packageBins, readManifest } from './package-bins.js'
import { excludeFromGit } from './git-exclude.js'
import { nodeLinkFs } from './worktree-deps.js'
import { entryExists, type PackageLink } from './command-link.js'
import { CLI_BIN_DIR } from './bin-dir.js'

/**
 * The skill, where the agent's harness looks for one (#1739). A harness discovers skills under a
 * directory of its own at the checkout root — `.claude/skills/<name>/SKILL.md` for Claude Code,
 * `.agents/skills/<name>/SKILL.md` for Codex — and a checkout under `.branches/` is its own
 * repository root to it, so nothing the project keeps in those directories reaches the agent.
 * Every checkout the package creates therefore gets one symlink per harness, named as the skill
 * and pointing at this package, whose `SKILL.md` is the skill. One mechanism for every harness,
 * and the same text for every agent; a new harness is one more entry in {@link HARNESS_SKILL_DIRS}.
 */

/** The skill's name: the `name` in `SKILL.md`'s front matter, and the directory a harness lists it under. */
export const SKILL_NAME = 'branches'

/** Where each harness looks for skills, relative to the checkout root. */
export const HARNESS_SKILL_DIRS = ['.claude/skills', '.agents/skills'] as const

/**
 * This package's directory — the one holding `SKILL.md`. Beside `dist/`, so it is the same path
 * from a workspace checkout and from an installed package.
 */
export const SKILL_DIR = join(dirname(fileURLToPath(import.meta.url)), '..')

/**
 * A skill to link into a checkout: its name (the directory a harness lists it under) and the
 * directory holding its `SKILL.md`.
 *
 * A caller names the skills it ships itself and wants in every checkout it makes, skills that
 * live with the caller and not in the repository. A skill a project uses
 * is the project's own tracked `.claude/skills/<name>`, in every worktree by itself.
 */
export interface SkillLink {
  name: string
  dir: string
  /** The package whose command the skill's text runs, when it teaches one: put on the agent's PATH (`command-link.ts`). */
  package?: PackageLink
}

/**
 * A module's skill, as it is linked: its folder, and, for one that teaches a
 * command, the package it is in with that command, which the agent is given on its PATH
 * (`command-link.ts`). One whose package has no such command is linked without it.
 */
export async function skillLink(skill: { name: string; dir: string | URL; command?: string }): Promise<SkillLink> {
  const given = resolve(typeof skill.dir === 'string' ? skill.dir : fileURLToPath(skill.dir))
  const dir = await realpath(given).catch(() => given)
  if (skill.command === undefined) return { name: skill.name, dir }
  const pkg = await packageOf(dir)
  const bin = pkg && packageBins(pkg.name, pkg.bin, pkg.dir)[skill.command]
  return bin === undefined ? { name: skill.name, dir } : { name: skill.name, dir, package: { name: pkg!.name, dir: pkg!.dir, bins: { [skill.command]: bin } } }
}

/** The package `dir` is in: the nearest folder up from it, itself first, whose `package.json` names one. */
async function packageOf(dir: string): Promise<{ name: string; bin: unknown; dir: string } | undefined> {
  const manifest = await readManifest(join(dir, 'package.json'))
  if (typeof manifest?.name === 'string') return { name: manifest.name, bin: manifest.bin, dir }
  return dirname(dir) === dir ? undefined : packageOf(dirname(dir))
}

/**
 * This package's own skill, as a {@link SkillLink}, with its command: the skill's text runs
 * `branches`, this copy, which every run's agent has on its PATH (`command-link.ts`).
 */
export const OWN_SKILL: SkillLink = { name: SKILL_NAME, dir: SKILL_DIR, package: { name: '@openagt/git-branches', dir: SKILL_DIR, bins: { branches: join(CLI_BIN_DIR, 'branches') } } }

/**
 * Link the skill into `checkout` for every harness — this package's own, plus whatever `skills`
 * the caller names (see {@link SkillLink}) — and hide the links from the project's git (see
 * {@link hideLink}): a symlink at the checkout root would otherwise ride any sweeping `git add -A`
 * onto the agent's branch. Best-effort: an entry already at a link's path is left alone and is not
 * hidden, a link of this package's that points nowhere is made again, and a link that cannot be
 * made is a worse run, not a failed one.
 */
export async function linkSkill(repo: string, checkout: string, skills: readonly SkillLink[] = [], git: GitRunner = nodeGitRunner()): Promise<void> {
  await linkSkills(repo, checkout, [OWN_SKILL, ...skills], git, (dir, name) => hideLink(repo, checkout, dir, name, git))
}

/**
 * Link `skills` into a folder that is no checkout: a session's own folder, which has no project and
 * no git. The same links a checkout gets for each harness and each skill's package, without this
 * package's own skill, which is about branches, and with nothing to hide from a git that is not there.
 * Or the own folder of a run that works in the project's (`in-folder.ts`), `beside` being the
 * project's: a skill it has there itself, for a harness, gets no second one by its name.
 */
export async function linkSkillsInFolder(folder: string, skills: readonly SkillLink[], git: GitRunner = nodeGitRunner(), beside?: string): Promise<void> {
  await linkSkills(folder, folder, skills, git, undefined, beside)
}

/** Each of `skills` linked under `root` for every harness, each link hidden by `hide` when there is one. */
async function linkSkills(repo: string, root: string, skills: readonly SkillLink[], git: GitRunner, hide?: (dir: string, name: string) => Promise<void>, beside?: string): Promise<void> {
  const fs = nodeLinkFs()
  for (const skill of skills) {
    for (const dir of HARNESS_SKILL_DIRS) {
      try {
        const path = join(root, dir, skill.name)
        // The project's own copy, tracked or not, stays, and is not hidden: that would hide what a person adds there.
        if (await entryExists(path) || (beside !== undefined && (await entryExists(join(beside, dir, skill.name))))) continue
        await fs.mkdir(join(root, dir))
        await hide?.(dir, skill.name).catch(() => {})
        await fs.symlinkDir(skill.dir, path)
      } catch {
        // A filesystem that refuses the link: the agent still starts, without the skill.
      }
    }
  }
}

/** The paths of a skill's links, relative to a checkout: its text, for every harness. */
export function skillLinkPaths(skill: SkillLink): string[] {
  return HARNESS_SKILL_DIRS.map(dir => `${dir}/${skill.name}`)
}

/** The file a skill's link is hidden by, in the folder the link is in. */
const IGNORE_FILE = '.gitignore'

/**
 * Hide the link `<dir>/<name>` by a line in `<dir>/.gitignore` of the agent's checkout, a file that
 * names itself too, so it is hidden as well. The file is in that checkout only: a person who adds a
 * skill of the same name in their own checkout sees it in git, where a rule in the repository's
 * exclude file, read by every checkout of it, hid it from them too. A project that tracks its own
 * `<dir>/.gitignore` gets no line in it, which would be work for the agent to commit: there the
 * link is hidden by the repository's exclude file.
 */
async function hideLink(repo: string, checkout: string, dir: string, name: string, git: GitRunner): Promise<void> {
  const tracked = (await git(['ls-files', '--', `${dir}/${IGNORE_FILE}`], checkout)).trim() !== ''
  if (tracked) return excludeFromGit(repo, `/${dir}/${name}`, undefined, git)
  const file = join(checkout, dir, IGNORE_FILE)
  const current = await readFile(file, 'utf8').catch(() => `/${IGNORE_FILE}\n`)
  if (current.split('\n').includes(`/${name}`)) return
  await writeFile(file, (current.endsWith('\n') ? current : `${current}\n`) + `/${name}\n`)
}
