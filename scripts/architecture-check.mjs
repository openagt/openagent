// Keeps a change to the architecture red until the architecture's reviewer validates it (#2841). Such a
// change is one to the Hooks API (the public types of `@openagt/hooks`), or a package that gains an
// `@openagt/*` dependency; one that goes is fine. Four kinds never count (#2960): one on `@openagt/hooks`,
// which every plugin has; a dev dependency, which is for tests and is not installed with the package;
// any of `@openagt/dashboard`'s, the distribution, which lists every package OpenAgent ships; and one on a
// `util-*` package (#3003), a library that does one thing and knows nothing of OpenAgent, so a plugin that
// uses it depends on no other plugin. A `util-*` package is one only while it is no module (no `./module`,
// no `./dashboard`), and every `@openagt/*` dependency of its own counts, one on `@openagt/hooks` too.
// `.github/workflows/architecture.yml` runs it:
//
//   node scripts/architecture-check.mjs check      the pull request's check: red while such a change waits
//   node scripts/architecture-check.mjs validate   answers the reviewer's `/validate`, and repeats the check
//
// To see what the check finds between two commits, in any checkout:
//
//   node scripts/architecture-check.mjs changes origin/main HEAD
//
// `check` reads pull requests of anyone, so nothing of the pull request is ever run: its files are read
// out of git, and compiled by this checkout's compiler and settings.
//
// What is validated is the pull request's own change, not the state it leads to: main changes the Hooks
// API often, and merging main into a validated pull request must not ask for a second validation.
import { execFileSync, spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, posix } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = realpathSync(join(fileURLToPath(import.meta.url), '..', '..'))
const HOOKS = 'packages/hooks'
const WORKFLOW = 'architecture.yml'
const MAX_BUFFER = 256 * 1024 * 1024

const gitIn = cwd => (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: MAX_BUFFER, stdio: ['ignore', 'pipe', 'pipe'] })

// ───────────────────────────── The Hooks API ─────────────────────────────

/**
 * The text of a declaration file as lines that each say where they are: a member after the declaration
 * it is in, and each name of an import or export list on its own line. So a line compares by itself,
 * whatever else changed around it.
 */
export function locatedLines(text) {
  const oneNameEach = text.replace(/^(import|export)( type)? \{([^}]*)\}(.*)$/gm, (_, word, type = '', names, rest) =>
    names.split(',').map(name => name.trim()).filter(Boolean).map(name => `${word}${type} { ${name} }${rest}`).join('\n'),
  )
  const located = []
  const open = []
  for (const line of oneNameEach.split('\n')) {
    if (line.trim() === '') continue
    const depth = Math.floor(/^ */.exec(line)[0].length / 4)
    const words = line.trim()
    located.push([...open.slice(0, depth), words].join(' › '))
    // `} | {` goes on with the declaration it closes a part of
    open[depth] = /^[}\])]/.test(words) && open[depth] !== undefined ? `${open[depth]} ${words}` : words
    open.length = depth + 1
  }
  return located
}

/** The declaration files `exports` (a package.json's) leads to: its entries, and each file they import. */
function publicFiles(dir, exports) {
  const found = new Set()
  const visit = (file, from) => {
    if (found.has(file)) return
    if (!existsSync(join(dir, file))) throw new Error(`${HOOKS}: ${from} leads to ${file}, which its sources do not declare`)
    found.add(file)
    for (const [, specifier] of readFileSync(join(dir, file), 'utf8').matchAll(/(?:from |import |import\()["'](\.[^"']+)["']/g)) {
      visit(posix.join(posix.dirname(file), specifier).replace(/\.js$/, '.d.ts'), file)
    }
  }
  for (const [entry, target] of Object.entries(exports)) visit(posix.relative('dist', posix.normalize(target.types)), `its entry "${entry}"`)
  return [...found].sort()
}

/** The Hooks API as of the commit `ref` of the repository `repo`, as `locatedLines`. */
export function hooksApi(repo, ref) {
  const git = gitIn(repo)
  const work = mkdtempSync(join(tmpdir(), 'hooks-api-'))
  try {
    const archive = execFileSync('git', ['archive', ref, `${HOOKS}/src`], { cwd: repo, maxBuffer: MAX_BUFFER, stdio: ['ignore', 'pipe', 'pipe'] })
    mkdirSync(join(work, 'out'))
    execFileSync('tar', ['-x', '-C', work], { input: archive })
    symlinkSync(join(ROOT, HOOKS, 'node_modules'), join(work, 'node_modules'))
    writeFileSync(
      join(work, 'tsconfig.json'),
      JSON.stringify({
        extends: join(ROOT, HOOKS, 'tsconfig.build.json'),
        compilerOptions: { rootDir: `${HOOKS}/src`, outDir: 'out', emitDeclarationOnly: true, declarationMap: false, removeComments: true },
        include: [`${HOOKS}/src`],
        exclude: [`${HOOKS}/src/**/*.test.ts`],
      }),
    )
    // A type error is CI's to report: the declarations are written all the same, and a missing one throws
    // below. Without this process's environment, which holds the token.
    const { error } = spawnSync(join(ROOT, HOOKS, 'node_modules', '.bin', 'tsc'), ['-p', work], { stdio: 'ignore', env: { PATH: process.env.PATH } })
    if (error) throw error

    const { exports } = JSON.parse(git('show', `${ref}:${HOOKS}/package.json`))
    const entries = Object.entries(exports).map(([entry, target]) => `package.json › ${JSON.stringify(entry)}: ${target.types}`)
    const out = join(work, 'out')
    return [...entries, ...publicFiles(out, exports).flatMap(file => locatedLines(readFileSync(join(out, file), 'utf8')).map(line => `${file} › ${line}`))]
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

/** The lines that differ between `before` and `after`, each with `+ ` or `- ` before it. */
export function lineChanges(before, after) {
  const work = mkdtempSync(join(tmpdir(), 'hooks-api-diff-'))
  try {
    writeFileSync(join(work, 'before'), before.map(line => `${line}\n`).join(''))
    writeFileSync(join(work, 'after'), after.map(line => `${line}\n`).join(''))
    const { status, stdout, stderr } = spawnSync('git', ['diff', '--no-index', '--no-color', '--no-ext-diff', '--text', '-U0', 'before', 'after'], { cwd: work, encoding: 'utf8', maxBuffer: MAX_BUFFER })
    if (status !== 0 && status !== 1) throw new Error(`git diff failed: ${stderr}`)
    const hunks = stdout.indexOf('\n@@')
    if (hunks === -1) return []
    return stdout.slice(hunks).split('\n').filter(line => /^[+-]/.test(line)).map(line => `${line[0]} ${line.slice(1)}`)
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

// ───────────────────────────── The dependencies ─────────────────────────────

const DEPENDENCY_FIELDS = ['dependencies', 'peerDependencies', 'optionalDependencies']

/** Whether a package.json is a `util-*` package's: named so, and no module, neither a `./module` nor a `./dashboard` entry. */
export function isUtil(manifest) {
  const exports = typeof manifest.exports === 'object' && manifest.exports !== null ? manifest.exports : {}
  return typeof manifest.name === 'string' && manifest.name.startsWith('@openagt/util-') && !Object.hasOwn(exports, './module') && !Object.hasOwn(exports, './dashboard')
}

/** Every dependency on an `@openagt/*` package that a package.json of the commit `ref` has, those that never count (above) left out: `<package> -> @openagt/<name>`. */
export function openagtDependencies(repo, ref) {
  const git = gitIn(repo)
  const found = new Set()
  const files = git('ls-tree', '-r', '-z', '--name-only', ref).split('\0').filter(file => posix.basename(file) === 'package.json')
  const manifests = files.map(file => ({ file, manifest: JSON.parse(git('show', `${ref}:${file}`)) }))
  const utils = new Set(manifests.filter(({ manifest }) => isUtil(manifest)).map(({ manifest }) => manifest.name))
  for (const { file, manifest } of manifests) {
    // On one line whatever the name holds: the run's log reads a line that starts with `::` as a command
    const name = String(manifest.name ?? file).replace(/\s+/g, ' ')
    if (name === '@openagt/dashboard') continue
    for (const field of DEPENDENCY_FIELDS) {
      for (const [dependency, spec] of Object.entries(manifest[field] ?? {})) {
        // The version first: `"tasks": "workspace:@openagt/queue@*"` is a dependency on the queue, whatever its name
        const on = /@openagt\/[\w.-]+/.exec(`${spec} ${dependency}`)?.[0]
        if (on === undefined || utils.has(on)) continue
        if (on !== '@openagt/hooks' || utils.has(name)) found.add(`${name} -> ${on}`)
      }
    }
  }
  return [...found].sort()
}

// ───────────────────────────── The verdict ─────────────────────────────

/** What the commit `head` changes in the architecture since it left `base`: `api`, lines of the Hooks API, and `dependencies`, the new ones. */
export function architectureChange(repo, base, head) {
  const fork = gitIn(repo)('merge-base', base, head).trim()
  const before = new Set(openagtDependencies(repo, fork))
  return {
    api: lineChanges(hooksApi(repo, fork), hooksApi(repo, head)),
    dependencies: openagtDependencies(repo, head).filter(dependency => !before.has(dependency)),
  }
}

/** What of `change` still waits for a validation, given `validated`, the change that had one (`null`: none had). */
export function unvalidated(change, validated) {
  const sameApi = validated !== null && JSON.stringify(validated.api) === JSON.stringify(change.api)
  return {
    api: sameApi ? [] : change.api,
    dependencies: change.dependencies.filter(dependency => !validated?.dependencies.includes(dependency)),
  }
}

const isNothing = change => change.api.length === 0 && change.dependencies.length === 0

/** `change` in words, for the run's page. */
export function changeText({ api, dependencies }) {
  const parts = []
  if (dependencies.length > 0) parts.push(['New `@openagt/*` dependencies:', '', ...dependencies.map(dependency => `    ${dependency}`)])
  if (api.length > 0) parts.push(['Changes to the Hooks API (the public types of `@openagt/hooks`):', '', ...api.map(line => `    ${line}`)])
  return parts.map(lines => lines.join('\n')).join('\n\n')
}

// ───────────────────────────── The validation ─────────────────────────────

const BOT = 'github-actions[bot]'
const MARK = /<!-- architecture-validated: ([0-9a-f]{40}) -->/

/** Whether a comment asks to validate: its first line is `/validate`, alone. */
export const asksToValidate = body => /^\/validate[ \t]*(\r?\n|$)/.test(body)

/** The answer to `/validate`, which keeps the commit it validated for the checks to come. */
export const validationReply = sha => `Validated: the Hooks API and the \`@openagt/*\` dependencies as of ${sha}.\n\n<!-- architecture-validated: ${sha} -->`

/** The commit validated last, by the pull request's `comments` (oldest first): `null` when none was. */
export function validatedCommit(comments) {
  // Only the workflow's own answers: anyone can write the mark
  const marks = comments.filter(comment => comment.user?.login === BOT).map(comment => MARK.exec(comment.body)?.[1]).filter(Boolean)
  return marks.at(-1) ?? null
}

/** Prints `text`, on the run's page too. */
function say(text) {
  console.log(text)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n\n`)
}

const gh = (...args) => execFileSync('gh', ['api', ...args], { encoding: 'utf8', maxBuffer: MAX_BUFFER, stdio: ['ignore', 'pipe', 'inherit'] })

/** The pull request's check: whether it passes. Red, it asks the agent of the pull request to explain the change to the reviewer (#3008). */
function check({ repository, number, baseRef, head, reviewer }) {
  const git = gitIn(ROOT)
  const base = 'refs/architecture/base'
  git('fetch', '--quiet', 'origin', `+refs/heads/${baseRef}:${base}`, head)
  const change = architectureChange(ROOT, base, head)
  if (isNothing(change)) {
    say('The Hooks API is unchanged and no package gains an `@openagt/*` dependency that counts: nothing to validate.')
    return true
  }

  const sha = validatedCommit(JSON.parse(gh('--paginate', '--slurp', `repos/${repository}/issues/${number}/comments?per_page=100`)).flat())
  let validated = null
  if (sha !== null) {
    try {
      git('fetch', '--quiet', 'origin', sha)
      validated = architectureChange(ROOT, base, sha)
    } catch (error) {
      say(`The change validated at ${sha} cannot be read any more, so it counts for nothing: ${error.message}`)
    }
  }
  const waiting = unvalidated(change, validated)
  if (isNothing(waiting)) {
    say(`@${reviewer} validated this change to the architecture, at ${sha}.\n\n${changeText(change)}`)
    return true
  }
  say(
    `${changeText(waiting)}\n\n` +
      (validated === null ? '' : `Changed since the last validation, at ${sha}.\n\n`) +
      `@${reviewer} must \`/validate\` this change.\n\n` +
      `Ping @${reviewer} and explain why the changes listed above are needed. ` +
      `Assume @${reviewer} has read nothing else of this pull request: not its description, its diff, its issue or its ticket. ` +
      `So explain it step by step, giving all the context it needs, so that your comment alone is enough for @${reviewer} to decide whether to validate them.`,
  )
  return false
}

const CHECK_TIMEOUT_MS = 10 * 60_000
/** How long the check of a commit pushed just before the comment may take to show */
const CHECK_STARTS_MS = 60_000
const POLL_MS = 10_000

/** Answers the reviewer's `/validate`, then repeats the checks of the commit it validated that did not pass. */
async function validate({ repository, number, comment }) {
  if (!asksToValidate(comment)) return say('Not a `/validate`: its first line says more than that.')
  const { sha } = JSON.parse(gh(`repos/${repository}/pulls/${number}`)).head
  // Before the checks are looked at: one that starts from here on reads it
  gh(`repos/${repository}/issues/${number}/comments`, '-f', `body=${validationReply(sha)}`)

  const started = Date.now()
  for (;;) {
    const runs = JSON.parse(gh(`repos/${repository}/actions/workflows/${WORKFLOW}/runs?event=pull_request&head_sha=${sha}&per_page=100`)).workflow_runs
    const waited = Date.now() - started
    if (runs.length === 0 && waited > CHECK_STARTS_MS) return say(`Validated ${sha}, which has no check to repeat: the next push's reads it.`)
    if (runs.length > 0 && runs.every(run => run.status === 'completed')) {
      // One of a fork that waits for a maintainer to let it run (`action_required`) reads the validation once it does
      const red = runs.filter(run => !['success', 'action_required'].includes(run.conclusion))
      for (const run of red) gh('-X', 'POST', `repos/${repository}/actions/runs/${run.id}/rerun-failed-jobs`)
      return say(`Validated ${sha}. Checks repeated: ${red.length}.`)
    }
    if (waited > CHECK_TIMEOUT_MS) throw new Error(`The check of ${sha} did not end in ${CHECK_TIMEOUT_MS / 60_000} minutes: re-run it by hand.`)
    await new Promise(resolve => setTimeout(resolve, POLL_MS))
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { env } = process
  const [command, ...args] = process.argv.slice(2)
  const pullRequest = { repository: env.GITHUB_REPOSITORY, number: env.PR_NUMBER }
  if (command === 'check') {
    if (!check({ ...pullRequest, baseRef: env.BASE_REF, head: env.HEAD_SHA, reviewer: env.REVIEWER })) process.exitCode = 1
  } else if (command === 'validate') {
    await validate({ ...pullRequest, comment: env.COMMENT })
  } else if (command === 'changes' && args.length === 2) {
    console.log(changeText(architectureChange(process.cwd(), ...args)) || 'No change to the architecture.')
  } else throw new Error('Usage: node scripts/architecture-check.mjs check | validate | changes <base> <head>')
}
