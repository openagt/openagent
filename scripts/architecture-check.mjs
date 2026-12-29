// The architecture's check, `architecture lint-commit`, every commit's, a pull request's and main's (#3018):
// red while a `util-*` package (#3003), a library that does one thing and knows nothing of OpenAgent, is a
// module (a `./module` or a `./dashboard` entry), or depends on an `@openagt/*` package other than another
// `util-*`, `@openagt/hooks` included. A dev dependency never counts: it is for tests, and is not installed
// with the package. It is the commit's state, not a change, that is checked: however such a package came in,
// every commit after it shows it.
//
// `.github/workflows/architecture.yml` runs it. To see what it finds in a commit of any checkout:
//
//   node scripts/architecture-check.mjs lint-commit HEAD
//
// It reads pull requests of anyone, so nothing of the pull request is ever run: its files are read out of git.
import { execFileSync } from 'node:child_process'
import { appendFileSync, realpathSync } from 'node:fs'
import { join, posix } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = realpathSync(join(fileURLToPath(import.meta.url), '..', '..'))
const MAX_BUFFER = 256 * 1024 * 1024

const gitIn = cwd => (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: MAX_BUFFER, stdio: ['ignore', 'pipe', 'pipe'] })

const DEPENDENCY_FIELDS = ['dependencies', 'peerDependencies', 'optionalDependencies']

/** Whether a package is a `util-*` one, by its name. */
const isUtil = name => name.startsWith('@openagt/util-')

/** The entries that make a package a module. */
const MODULE_ENTRIES = ['./module', './dashboard']

/** Each thing a `util-*` package of the commit `ref` is or has that it must not. */
export function forbiddenAt(repo, ref) {
  const git = gitIn(repo)
  const forbidden = new Set()
  const files = git('ls-tree', '-r', '-z', '--name-only', ref).split('\0').filter(file => posix.basename(file) === 'package.json')
  for (const file of files) {
    const manifest = JSON.parse(git('show', `${ref}:${file}`))
    // On one line whatever the name holds: the run's log reads a line that starts with `::` as a command
    const name = String(manifest.name ?? file).replace(/\s+/g, ' ')
    if (!isUtil(name)) continue
    const exports = typeof manifest.exports === 'object' && manifest.exports !== null ? manifest.exports : {}
    for (const entry of MODULE_ENTRIES) if (Object.hasOwn(exports, entry)) forbidden.add(`${name} is a module: it has a ${entry} entry`)
    for (const field of DEPENDENCY_FIELDS) {
      for (const [dependency, spec] of Object.entries(manifest[field] ?? {})) {
        // The version first: `"tasks": "workspace:@openagt/queue@*"` is a dependency on the queue, whatever its name
        const on = /@openagt\/[\w.-]+/.exec(`${spec} ${dependency}`)?.[0]
        if (on !== undefined && !isUtil(on)) forbidden.add(`${name} -> ${on}`)
      }
    }
  }
  return [...forbidden].sort()
}

/** What a commit's `util-*` packages are or have that they must not ({@link forbiddenAt}), in words, for the run's page. */
export function forbiddenText(forbidden) {
  if (forbidden.length === 0) return 'Every `util-*` package is no module and depends on no `@openagt/*` package but another `util-*`.'
  return [
    'Forbidden: a `util-*` package is no module (no `./module`, no `./dashboard` entry) and depends on no `@openagt/*` package but another `util-*` (#3003):',
    '',
    ...forbidden.map(thing => `    ${thing}`),
    '',
    'Change it so that no `util-*` package is a module, or depends on an `@openagt/*` package but another `util-*`.',
  ].join('\n')
}

/** Prints `text`, on the run's page too. */
function say(text) {
  console.log(text)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n\n`)
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, ...args] = process.argv.slice(2)
  if (command !== 'lint-commit' || args.length > 1) throw new Error('Usage: node scripts/architecture-check.mjs lint-commit [<commit>]')
  // The commit a push or a pull request brings, read out of git; a commit of this checkout's when named
  const { HEAD_SHA } = process.env
  const head = args[0] ?? HEAD_SHA ?? 'HEAD'
  if (args.length === 0 && HEAD_SHA) gitIn(ROOT)('fetch', '--quiet', 'origin', head)
  const forbidden = forbiddenAt(ROOT, head)
  say(forbiddenText(forbidden))
  if (forbidden.length > 0) process.exitCode = 1
}
