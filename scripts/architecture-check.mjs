// The architecture's two checks:
// - `architecture lint-change`, a pull request's (#2841): red on a change to the architecture until the
//   architecture's reviewer validates it. Such a change is one to the Hooks API (the public types of
//   `@openagt/hooks`), or a package that gains an `@openagt/*` dependency; one that goes is fine. Four
//   kinds never count (#2960): one on `@openagt/hooks`, which every plugin has; a dev dependency, which is
//   for tests and is not installed with the package; any of `@openagt/dashboard`'s, the distribution, which
//   lists every package OpenAgent ships; and one on a `util-*` package (#3003), a library that does one
//   thing and knows nothing of OpenAgent, so a plugin that uses it depends on no other plugin.
//   One on a plugin is no change to validate either: `lint-commit` forbids it.
// - `architecture lint-commit`, every commit's, a pull request's and main's: red while the commit breaks one
//   of two rules.
//   - Plugins are independent of each other (#3172): no package but `@openagt/dashboard` depends on a
//     plugin, a core module neither, through which a plugin would depend on another; and no plugin
//     `needs` another, but for the one in `NEEDS_ALLOWED`.
//   - A `util-*` package (#3018) is no module (no `./module`, no `./dashboard` entry), and depends on no
//     `@openagt/*` package other than another `util-*`, `@openagt/hooks` included.
//   That is no reviewer's to allow, so no validation turns it green; and it is the commit's state, not a
//   change, that is checked: however such a package came in, every commit after it shows it.
// `.github/workflows/architecture.yml` runs them:
//
//   node scripts/architecture-check.mjs lint-change   `architecture lint-change`: red while such a change waits
//   node scripts/architecture-check.mjs validate      answers the reviewer's `/validate`, and repeats the check
//   node scripts/architecture-check.mjs lint-commit   `architecture lint-commit`: red while a package breaks a rule
//
// To see what the checks find, in any checkout: between two commits, and in one.
//
//   node scripts/architecture-check.mjs lint-change origin/main HEAD
//   node scripts/architecture-check.mjs lint-commit HEAD
//
// `lint-change` reads pull requests of anyone, so nothing of the pull request is ever run: its files are read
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

/** Whether a package is a `util-*` one, by its name. */
const isUtil = name => name.startsWith('@openagt/util-')

/** `text` on one line, whatever a pull request put in it: the run's log reads a line that starts with `::` as a command. */
const oneLine = text => text.replace(/\s+/g, ' ')

/** The entries that make a package a module. */
const MODULE_ENTRIES = ['./module', './dashboard']

/** The one `needs` that is allowed, until Automations is no plugin any more (#3003): it starts GitHub replies' runs. */
const NEEDS_ALLOWED = ['@openagt/github-auto-reply needs scheduled-agents']

/** The source of a package's `./module` entry, given its package.json: `undefined` when it has no Node part, so is no plugin. */
export function moduleSource(file, manifest) {
  const entry = manifest.exports?.['./module']
  const built = typeof entry === 'string' ? entry : entry?.default
  return built && posix.join(posix.dirname(file), built.replace(/^\.\/dist\//, 'src/').replace(/\.js$/, '.ts'))
}

/** `defineModule({ name: …, plugin: { … }, hooks`, the `plugin` a plugin's alone, with comments between them or not. */
const GAP = String.raw`(?:\s|//.*\n)*`
const MODULE = new RegExp(String.raw`\bdefineModule\(\{${GAP}name: [^,{}]+,${GAP}(?:plugin: (\{[^{}]*\}),${GAP})?hooks\b`)

/**
 * What a module's source says it is, read without running it: whether it is a `plugin`, and the plugins
 * it `needs`. `undefined` when it is not written as every module is, so nothing is guessed.
 */
export function moduleKind(source) {
  const said = MODULE.exec(source)
  if (said === null) return undefined
  const [, plugin] = said
  const needs = /\bneeds: \[([^\]]*)\]/.exec(plugin ?? '')?.[1] ?? ''
  return { plugin: plugin !== undefined, needs: [...needs.matchAll(/['"]([^'"]+)['"]/g)].map(([, name]) => name) }
}

/**
 * What the packages of the commit `ref` say of the architecture: `dependencies`, each on an `@openagt/*`
 * package that counts (above), `<package> -> @openagt/<name>`; and `forbidden`, each thing that breaks a
 * rule of every commit's.
 */
export function packagesAt(repo, ref) {
  const git = gitIn(repo)
  const dependencies = new Set()
  const forbidden = new Set()
  const files = new Set(git('ls-tree', '-r', '-z', '--name-only', ref).split('\0'))
  const packages = [...files].filter(file => posix.basename(file) === 'package.json').map(file => {
    const manifest = JSON.parse(git('show', `${ref}:${file}`))
    return { file, manifest, name: oneLine(String(manifest.name ?? file)) }
  })

  const plugins = new Set()
  for (const { file, manifest, name } of packages) {
    const source = isUtil(name) ? undefined : moduleSource(file, manifest)
    if (source === undefined) continue
    const kind = files.has(source) ? moduleKind(git('show', `${ref}:${source}`)) : undefined
    if (kind === undefined) forbidden.add(`${name} does not say whether it is a plugin: ${source} has no \`defineModule({ name: …, plugin: { … }, hooks: … })\`, its \`plugin\` left out for a core module`)
    if (kind?.plugin) plugins.add(name)
    for (const need of kind?.needs ?? []) if (!NEEDS_ALLOWED.includes(`${name} needs ${need}`)) forbidden.add(`${name} needs ${need}`)
  }

  for (const { manifest, name } of packages) {
    if (name === '@openagt/dashboard') continue
    const exports = typeof manifest.exports === 'object' && manifest.exports !== null ? manifest.exports : {}
    if (isUtil(name)) for (const entry of MODULE_ENTRIES) if (Object.hasOwn(exports, entry)) forbidden.add(`${name} is a module: it has a ${entry} entry`)
    for (const field of DEPENDENCY_FIELDS) {
      for (const [dependency, spec] of Object.entries(manifest[field] ?? {})) {
        // The version first: `"tasks": "workspace:@openagt/queue@*"` is a dependency on the queue, whatever its name
        const on = /@openagt\/[\w.-]+/.exec(`${spec} ${dependency}`)?.[0]
        if (on === undefined || isUtil(on)) continue
        if (isUtil(name) || plugins.has(on)) forbidden.add(`${name} -> ${on}`)
        else if (on !== '@openagt/hooks') dependencies.add(`${name} -> ${on}`)
      }
    }
  }
  return { dependencies: [...dependencies].sort(), forbidden: [...forbidden].map(oneLine).sort() }
}

// ───────────────────────────── The verdict ─────────────────────────────

/** What the commit `head` changes in the architecture since it left `base`: `api`, lines of the Hooks API, and `dependencies`, the new ones. */
export function architectureChange(repo, base, head) {
  const fork = gitIn(repo)('merge-base', base, head).trim()
  const before = new Set(packagesAt(repo, fork).dependencies)
  return {
    api: lineChanges(hooksApi(repo, fork), hooksApi(repo, head)),
    dependencies: packagesAt(repo, head).dependencies.filter(dependency => !before.has(dependency)),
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

/** What of a commit breaks a rule of every commit's ({@link packagesAt}'s `forbidden`), in words, for the run's page. */
export function forbiddenText(forbidden) {
  if (forbidden.length === 0) return `No plugin depends on another (still allowed: ${NEEDS_ALLOWED.join(', ')}), and every \`util-*\` package is a library that knows nothing of OpenAgent.`
  return [
    'Forbidden:',
    '',
    ...forbidden.map(thing => `    ${thing}`),
    '',
    'The rules of every commit:',
    '- Plugins are independent of each other (#3172): no package but `@openagt/dashboard` depends on a plugin, and no plugin `needs` another. Move what they share to a `util-*` package, or have the plugin fill a hook.',
    '- A `util-*` package is no module (no `./module`, no `./dashboard` entry) and depends on no `@openagt/*` package but another `util-*` (#3003).',
    '',
    'No `/validate` allows it: change the code so that it follows the rules.',
  ].join('\n')
}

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

/** `architecture lint-change`, a pull request's: whether it passes. Red, it asks the agent of the pull request to explain the change to the reviewer (#3008), the Hooks API's as diffs (#3041). */
function lintChange({ repository, number, baseRef, head, reviewer }) {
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
      `So explain it step by step, giving all the context it needs, so that your comment alone is enough for @${reviewer} to decide whether to validate them.` +
      (waiting.api.length === 0
        ? ''
        : ' Also list all Hooks API changes in your comment, using code diff blocks. ' +
          `Above each block, link its file's diff: \`[<path>](https://github.com/${repository}/pull/${number}/files#diff-<sha256 of path>)\`.`),
  )
  return false
}

/** `architecture lint-commit`, every commit's: whether no package of the commit `head` breaks a rule. */
function lintCommit({ head }) {
  const { forbidden } = packagesAt(ROOT, head)
  say(forbiddenText(forbidden))
  return forbidden.length === 0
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
  if (command === 'lint-change' && args.length === 0) {
    if (!lintChange({ ...pullRequest, baseRef: env.BASE_REF, head: env.HEAD_SHA, reviewer: env.REVIEWER })) process.exitCode = 1
  } else if (command === 'lint-change' && args.length === 2) {
    // In any checkout, the change between two commits: no pull request, so no `/validate` is looked at
    console.log(changeText(architectureChange(process.cwd(), ...args)) || 'No change to the architecture.')
  } else if (command === 'lint-commit' && args.length <= 1) {
    // The commit a push or a pull request brings, read out of git as `lint-change` reads it; a commit of this checkout's when named
    const head = args[0] ?? env.HEAD_SHA ?? 'HEAD'
    if (args.length === 0 && env.HEAD_SHA) gitIn(ROOT)('fetch', '--quiet', 'origin', head)
    if (!lintCommit({ head })) process.exitCode = 1
  } else if (command === 'validate') {
    await validate({ ...pullRequest, comment: env.COMMENT })
  } else throw new Error('Usage: node scripts/architecture-check.mjs lint-change [<base> <head>] | lint-commit [<commit>] | validate')
}
