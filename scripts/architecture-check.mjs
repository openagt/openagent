// `architecture lint-change`, a check of pull requests (#3281): red on a change to what the packages offer each other, until the
// architecture's reviewer validates it. Such a change is one to:
// - What a package exports: the names its entries give, and the types of each, with every type those use. Some are plugin
//   hooks, which a package calls and others fill; they are listed apart. Its `./server` and `./dashboard` are its own two
//   halves, which no other package imports (`package-dependencies.test.mjs`), so they never count.
// - The commands (`branches push`): one that comes, goes or gets another name. Their arguments do not count.
// - The dependencies: a package that gains an `@openagt/*` dependency. One that goes is listed too, for the
//   reviewer to see the whole change, but needs no validation by itself. Four kinds never count:
//   one on `@openagt/plugins`, which every module has; a dev dependency, which is not installed with the package; any of
//   `@openagt/dashboard`'s, the distribution, which lists every package OpenAgent ships (#2960); and one on a `util-*`
//   package, a library that knows nothing of OpenAgent (#3003).
// `.github/workflows/architecture.yml` runs it:
//
//   node scripts/architecture-check.mjs lint-change   the check: red while such a change waits
//   node scripts/architecture-check.mjs validate      answers the reviewer's `/validate`, and repeats the check
//
// To see what a branch changes, in any checkout: between two commits.
//
//   node scripts/architecture-check.mjs lint-change origin/main HEAD
//
// What no validation allows is `architecture lint-commit`'s, which looks at a commit, not at a change:
// `package-dependencies.test.mjs`.
//
// Each commit's files are read out of git, and compiled, never run.
//
// What is validated is the pull request's own change, not the state it leads to: main changes often, and merging main into
// a validated pull request must not ask for a second validation.
import { execFileSync, spawn } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, posix } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = realpathSync(join(fileURLToPath(import.meta.url), '..', '..'))
const WORKFLOW = 'architecture.yml'
const MAX_BUFFER = 256 * 1024 * 1024
const DISTRIBUTION = '@openagt/dashboard'

const gitIn = cwd => (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: MAX_BUFFER, stdio: ['ignore', 'pipe', 'pipe'] })

// ───────────────────────────── The packages of a commit ─────────────────────────────

/** Runs `body` on the packages of the commit `ref` of the repository `repo`, in a folder of their own: each with its `dir` there. */
async function withPackages(repo, ref, body) {
  const work = realpathSync(mkdtempSync(join(tmpdir(), 'architecture-')))
  try {
    execFileSync('tar', ['-x', '-C', work], { input: execFileSync('git', ['archive', ref, 'packages'], { cwd: repo, maxBuffer: MAX_BUFFER, stdio: ['ignore', 'pipe', 'pipe'] }) })
    const packages = gitIn(repo)('ls-tree', '-r', '-z', '--name-only', ref, 'packages')
      .split('\0')
      .filter(file => posix.basename(file) === 'package.json')
      .map(file => ({ ...JSON.parse(readFileSync(join(work, file), 'utf8')), dir: posix.dirname(file) }))
      .filter(manifest => /^@openagt\/[\w.-]+$/.test(manifest.name))
    return await body(work, packages)
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

// ───────────────────────────── The exports ─────────────────────────────

/** A package's own two halves, which only the package itself and the dashboard's loader use. */
const OWN_ENTRIES = ['./server', './dashboard', './package.json']

/** The source file of the entry whose types are at `types` (`./dist/index.d.ts`), in the package's folder. */
function sourceOf(work, { name, dir }, entry, types) {
  const built = types.replace(/^\.\/(dist\/)?/, '').replace(/\.d\.ts$/, '')
  // The dashboard parts' types are built from the package's folder into one of their own, `dist/parts-types/dashboard/…`
  const paths = types.startsWith('./dist/') ? [`src/${built}`, built.replace(/^[^/]*-types\//, '')] : [built.replace(/\.ts$/, '')]
  const source = paths.flatMap(path => [`${path}.ts`, `${path}.tsx`]).find(path => existsSync(join(work, dir, path)))
  if (source === undefined) throw new Error(`${name}: no source is found of its entry "${entry}", ${types}`)
  return source
}

/** Each entry of a package others may import: its name, and its source file when it is code. */
const entriesOf = (work, pkg) =>
  Object.entries(typeof pkg.exports === 'object' && pkg.exports !== null ? pkg.exports : {})
    .filter(([entry]) => !OWN_ENTRIES.includes(entry))
    .map(([entry, target]) => {
      const types = target?.types ?? (/\.ts$/.test(target) ? target : undefined)
      return types === undefined ? { entry } : { entry, source: sourceOf(work, pkg, entry, types) }
    })

/** Writes the declaration files of the packages' entries, and of all they import, into `out`. */
async function emitDeclarations(work, packages, out) {
  const paths = {}
  for (const pkg of packages) {
    // What it uses from npm, as this checkout has it
    const installed = join(ROOT, pkg.dir, 'node_modules')
    if (existsSync(installed)) symlinkSync(installed, join(work, pkg.dir, 'node_modules'))
    for (const { entry, source } of pkg.entries) if (source) paths[posix.join(pkg.name, entry)] = [`./${pkg.dir}/${source}`]
  }
  if (Object.keys(paths).length === 0) return
  writeFileSync(
    join(work, 'tsconfig.json'),
    JSON.stringify({
      extends: join(ROOT, 'tsconfig.dashboard.json'),
      compilerOptions: { noEmit: false, declaration: true, emitDeclarationOnly: true, removeComments: true, stripInternal: true, noCheck: true, types: ['node', 'vite/client'], typeRoots: [join(ROOT, 'packages/ui/node_modules/@types'), join(ROOT, 'packages/ui/node_modules')], rootDir: '.', outDir: out, paths },
      files: Object.values(paths).flat(),
    }),
  )
  // A type error is CI's to report: the declarations are written all the same, and a missing one throws where it is read.
  // Without this process's environment, which holds the token.
  await new Promise((resolve, reject) =>
    spawn(join(ROOT, 'node_modules/.bin/tsc'), ['-p', work], { stdio: 'ignore', env: { PATH: process.env.PATH } }).on('error', reject).on('close', resolve),
  )
}

/** The lines of a declaration that each say where they are: a member after what it is in. So a line compares by itself, whatever else changed around it. */
export function locatedLines(text) {
  const located = []
  const open = []
  for (const line of text.split('\n')) {
    // A line that only closes what is around it says nothing, and what a class keeps private is no one else's
    if (/^[\s}\]);]*$|^ *private /.test(line)) continue
    const depth = Math.floor(/^ */.exec(line)[0].length / 4)
    const words = line.trim()
    // `} | {` goes on with the declaration it closes a part of
    open[depth] = /^[}\])]/.test(words) && open[depth] !== undefined ? `${open[depth]} ${words}` : words
    open.length = depth + 1
    located.push(open.join(' › '))
  }
  return located
}

const DECLARATION = /^(?:export )?(?:default )?(?:declare )?(?:abstract )?(interface|type|class|enum|namespace|function|const|let|var) ([\w$]+)/
const NAMES = /^(import|export) (type )?(?:([\w$]+)(?:, )?)?(?:\{([^}]*)\}|\* as ([\w$]+)|(\*))?(?: from)? ?(?:["']([^"']+)["'])?/

/** A declaration file as the compiler writes it: what it declares, imports and exports, each by name, and what it adds to another module. */
function readDeclarations(path) {
  const statements = []
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    if (/^[a-z]/.test(line)) statements.push(line)
    else if (statements.length > 0) statements[statements.length - 1] += `\n${line}`
  }
  const file = { declared: new Map(), imported: new Map(), exported: new Map(), stars: [], added: [], from: new Set() }
  for (const statement of statements) {
    if (/^declare (module|global)\b/.test(statement)) {
      file.added.push(statement)
      continue
    }
    const declaration = DECLARATION.exec(statement)
    if (declaration) {
      const [, kind, name] = declaration
      // A constant's own text or number is no part of its type: rewording a prompt changes nothing for who imports it
      const text = statement.trim().replace(/^(export |default |declare )*/, '').replace(/^(const [\w$]+) = (?:(["'`])[^]*\2|-?[\d.]+);$/, (_, constant, quote) => `${constant}: ${quote ? 'string' : 'number'};`)
      // An interface, or a function, may be declared in parts
      const parts = file.declared.get(name)?.parts ?? []
      file.declared.set(name, { name, kind, parts: [...parts, text] })
      if (/^export /.test(statement)) file.exported.set(/^export default /.test(statement) ? 'default' : name, { local: name })
      continue
    }
    const names = NAMES.exec(statement)
    if (!names) continue
    const [, word, , alone, list, namespace, star, from] = names
    if (from) file.from.add(from)
    const named = (list ?? '').split(',').map(each => each.trim().replace(/^type /, '')).filter(Boolean).map(each => each.split(' as '))
    if (word === 'import') {
      if (alone) file.imported.set(alone, { from, name: 'default' })
      if (namespace) file.imported.set(namespace, { from, name: '*' })
      for (const [name, as = name] of named) file.imported.set(as, { from, name })
    } else {
      // `export default _default;`
      if (alone === 'default') file.exported.set('default', { local: /^export default ([\w$]+)/.exec(statement)?.[1] })
      if (namespace) file.exported.set(namespace, { from, name: '*' })
      if (star) file.stars.push(from)
      for (const [name, as = name] of named) file.exported.set(as, from ? { from, name } : { local: name })
    }
  }
  return file
}

/** The kinds of declaration that are no type: a type names one by `typeof`. */
const VALUES = ['function', 'const', 'let', 'var']

/** The names a declaration's text uses. */
function namesIn(text) {
  const words = text.replace(/(?<!import\()(["'])(?:(?!\1).)*\1/g, '')
  return {
    names: new Set(words.match(/[A-Za-z_$][\w$]*/g)),
    values: new Set([...words.matchAll(/(?:typeof |\[)([A-Za-z_$][\w$]*)/g)].map(([, name]) => name)),
    /** `import("./x.js").Name`, and `typeof import("./x.js")`, all it gives. */
    imports: [...words.matchAll(/import\(["']([^"']+)["']\)(?:\.([\w$]+))?/g)].map(([, from, name = '*']) => ({ from, name })),
  }
}

/** Whether what a module fills is declared by this export: `SessionPlugin`, or the places of the dashboard, `ViewPlaces`. */
const isHooks = name => /(Plugin|Places)$/.test(name)

/** What a package exports, by its declaration files in `out`: lines that each say what they are part of, those of its plugin hooks apart. */
function exportsOf(out, { name: pkg, dir, entries }) {
  const files = new Map()
  const read = path => {
    if (!files.has(path)) {
      if (!existsSync(join(out, path))) throw new Error(`${pkg}: no declarations were written of ${path}`)
      files.set(path, readDeclarations(join(out, path)))
    }
    return files.get(path)
  }
  /** The declaration file of the module `from` names in `path`; none for another package's. */
  const pathOf = (path, from) => {
    if (!from.startsWith('.')) return undefined
    const base = posix.join(posix.dirname(path), from).replace(/\.(js|tsx?)$/, '')
    return [`${base}.d.ts`, `${base}/index.d.ts`].find(each => existsSync(join(out, each)))
  }

  /** What the module `path` exports, by name: the declaration of each, or whose it is when it is another package's. */
  const exportedBy = (path, seen = new Set()) => {
    const found = new Map()
    if (seen.has(path)) return found
    seen.add(path)
    const file = read(path)
    for (const [as, { local, from, name }] of file.exported) found.set(as, local !== undefined ? named(path, local) : given(path, from, name))
    for (const from of file.stars) {
      const target = pathOf(path, from)
      if (target === undefined) found.set(`* from ${from}`, { from })
      else for (const [name, what] of exportedBy(target, seen)) if (name !== 'default' && !found.has(name)) found.set(name, what)
    }
    return found
  }
  /** What `name` of the module `from` is, as `path` imports it. */
  const given = (path, from, name) => {
    const target = pathOf(path, from)
    if (target === undefined) return { from }
    return name === '*' ? { all: target } : exportedBy(target).get(name)
  }
  /** What `name` is in the file `path`: what it declares, or imports. */
  const named = (path, name) => {
    const { declared, imported } = read(path)
    if (declared.has(name)) return { path, declaration: declared.get(name) }
    const from = imported.get(name)
    return from && given(path, from.from, from.name)
  }

  /** Adds to `reached` what `what` is, and all it uses. */
  const reach = (what, reached) => {
    if (what?.all) for (const each of exportedBy(what.all).values()) reach(each, reached)
    if (!what?.declaration || reached.has(what.declaration)) return
    reached.add(what.declaration)
    reachText(what.path, what.declaration.parts.join('\n'), reached)
  }
  const reachText = (path, text, reached) => {
    const { names, values, imports } = namesIn(text)
    for (const name of names) {
      const used = named(path, name)
      if (!VALUES.includes(used?.declaration?.kind) || values.has(name)) reach(used, reached)
    }
    for (const { from, name } of imports) reach(given(path, from, name), reached)
  }

  const hooks = new Set()
  const reached = new Set()
  const lines = { hooks: [], exports: [] }
  const added = new Set()
  for (const { entry, source } of entries) {
    if (source === undefined) {
      lines.exports.push(JSON.stringify(entry))
      continue
    }
    const path = `${dir}/${source.replace(/\.tsx?$/, '.d.ts')}`
    for (const [name, what] of exportedBy(path)) {
      const type = what?.declaration && !VALUES.includes(what.declaration.kind) && what.declaration.kind !== 'class' ? 'type ' : ''
      const as = what?.declaration && what.declaration.name !== name ? ` = ${what.declaration.name}` : ''
      lines[isHooks(name) ? 'hooks' : 'exports'].push(`${JSON.stringify(entry)} › ${type}${name}${as}${what?.from && !name.startsWith('* from') ? ` from ${what.from}` : ''}`)
      reach(what, isHooks(name) ? hooks : reached)
    }
    // The places a package adds to another's (`declare module '@openagt/ui/module'`) are under no name of its own
    const seen = new Set()
    const look = file => {
      if (file === undefined || seen.has(file)) return
      seen.add(file)
      for (const text of read(file).added) {
        added.add(text)
        reachText(file, text, hooks)
      }
      for (const from of read(file).from) look(pathOf(file, from))
    }
    look(path)
  }
  const linesOf = declarations => [...declarations].flatMap(({ parts }) => parts.flatMap(locatedLines))
  const all = {
    hooks: [...lines.hooks, ...[...added].flatMap(locatedLines), ...linesOf(hooks)],
    exports: [...lines.exports, ...linesOf([...reached].filter(declaration => !hooks.has(declaration)))],
  }
  return { hooks: all.hooks.map(line => `${pkg} › ${line}`), exports: all.exports.map(line => `${pkg} › ${line}`) }
}

// ───────────────────────────── The commands ─────────────────────────────

/** A row of a command's help (`helpRows`): the form it is typed in, `push [--base <b>]`. */
const HELP_ROW = /^ *\[(['"`])(.*?)\1, /gm

/**
 * The commands of the packages, `branches push`, as their help lists them: each row's words before its arguments, after the
 * program the help is of (`usage: branches <command>`), or that the row itself begins with (`openagent vm on`).
 */
function commandsOf(work, repoFiles, packages) {
  const programs = packages.flatMap(({ name, bin }) => (typeof bin === 'string' ? [name.replace('@openagt/', '')] : Object.keys(bin ?? {})))
  const commands = new Set(programs)
  for (const { dir } of packages) {
    for (const file of repoFiles.filter(each => each.startsWith(`${dir}/src/`) && /\.ts$/.test(each) && !/\.test\.|\/e2e\//.test(each))) {
      const text = readFileSync(join(work, file), 'utf8')
      const program = programs.find(each => new RegExp(`\`usage: ${each} `).test(text))
      for (const [, , form] of text.matchAll(HELP_ROW)) {
        const words = /^[a-z][\w-]*(?: [a-z][\w-]*)*(?= |$)/.exec(form)?.[0]
        if (words === undefined) continue
        if (programs.includes(words.split(' ')[0]) && words.includes(' ') && program === undefined) commands.add(words)
        else if (program !== undefined) commands.add(`${program} ${words}`)
      }
    }
  }
  return [...commands].sort()
}

// ───────────────────────────── The dependencies ─────────────────────────────

const DEPENDENCY_FIELDS = ['dependencies', 'peerDependencies', 'optionalDependencies']

/** The dependencies of the packages on each other that count (above), `<package> -> @openagt/<name>`. */
function dependenciesOf(packages) {
  const dependencies = new Set()
  for (const manifest of packages) {
    if (manifest.name === DISTRIBUTION) continue
    for (const field of DEPENDENCY_FIELDS) {
      for (const [dependency, spec] of Object.entries(manifest[field] ?? {})) {
        // The version first: `"tasks": "workspace:@openagt/queue@*"` is a dependency on the queue, whatever its name
        const on = /@openagt\/[\w.-]+/.exec(`${spec} ${dependency}`)?.[0]
        if (on !== undefined && on !== '@openagt/plugins' && !on.startsWith('@openagt/util-')) dependencies.add(`${manifest.name} -> ${on}`)
      }
    }
  }
  return [...dependencies].sort()
}

// ───────────────────────────── The verdict ─────────────────────────────

/** What the packages of the commit `ref` offer each other, a list of lines of each kind. */
export function architectureAt(repo, ref) {
  return withPackages(repo, ref, async (work, manifests) => {
    const packages = manifests.map(pkg => ({ ...pkg, entries: entriesOf(work, pkg) }))
    const out = join(work, 'out')
    mkdirSync(out)
    await emitDeclarations(work, packages, out)
    const given = packages.map(pkg => exportsOf(out, pkg))
    return {
      hooks: given.flatMap(({ hooks }) => hooks),
      exports: given.flatMap(({ exports }) => exports),
      commands: commandsOf(work, gitIn(repo)('ls-tree', '-r', '-z', '--name-only', ref, 'packages').split('\0'), packages),
      dependencies: dependenciesOf(packages),
    }
  })
}

/** The lines of `lines` that `others` does not have as often. */
function without(lines, others) {
  const left = new Map()
  for (const line of others) left.set(line, (left.get(line) ?? 0) + 1)
  return lines.filter(line => {
    const count = left.get(line) ?? 0
    left.set(line, count - 1)
    return count <= 0
  })
}

/** The lines that differ between `before` and `after`, each with `+ ` or `- ` before it. */
const lineChanges = (before, after) => [...without(before, after).map(line => `- ${line}`), ...without(after, before).map(line => `+ ${line}`)]

/** What the commit `head` changes in the architecture since it left `base`: lines of each kind. */
export async function architectureChange(repo, base, head) {
  const fork = gitIn(repo)('merge-base', base, head).trim()
  const [before, after] = await Promise.all([architectureAt(repo, fork), architectureAt(repo, head)])
  // A type that becomes part of a plugin hook, or no longer is one, has not changed by that
  const changes = new Set(lineChanges([...before.hooks, ...before.exports], [...after.hooks, ...after.exports]))
  const ofHooks = new Set([...before.hooks, ...after.hooks])
  const hooks = [...changes].filter(line => ofHooks.has(line.slice(2)))
  return {
    hooks,
    exports: [...changes].filter(line => !hooks.includes(line)),
    commands: lineChanges(before.commands, after.commands),
    dependencies: lineChanges(before.dependencies, after.dependencies),
  }
}

/** What of `change` still waits for a validation, given `validated`, the change that had one (`null`: none had). */
export function unvalidated(change, validated) {
  const seen = new Set(Object.values(validated ?? {}).flat())
  return Object.fromEntries(Object.entries(change).map(([kind, lines]) => [kind, lines.filter(line => !seen.has(line))]))
}

/** Whether nothing of `change` needs a validation: a dependency that goes needs none. */
export const needsNone = ({ dependencies, ...others }) => Object.values(others).every(lines => lines.length === 0) && !dependencies.some(line => line.startsWith('+'))

const TITLES = {
  hooks: 'Changes to plugin hooks:',
  exports: 'Changes to what packages export (direct dependencies):',
  commands: 'Changes to commands:',
  dependencies: 'Changes to dependencies between packages:',
}

/** `change` in words, for the run's page. */
export const changeText = change =>
  Object.entries(TITLES)
    .filter(([kind]) => change[kind].length > 0)
    .map(([kind, title]) => [title, '', ...change[kind].map(line => `    ${line}`)].join('\n'))
    .join('\n\n')

// ───────────────────────────── The validation ─────────────────────────────

const BOT = 'github-actions[bot]'
const MARK = /<!-- architecture-validated: ([0-9a-f]{40}) -->/

/** Whether a comment asks to validate: its first line is `/validate`, alone. */
export const asksToValidate = body => /^\/validate[ \t]*(\r?\n|$)/.test(body)

/**
 * What a red check says: the changes that wait (`waiting`), new since the commit `validated` when one was, then what it asks the
 * agent of the pull request: to explain them to the reviewer (#3008), as diffs (#3041). In that order: an agent reads the end of a
 * failed check's log (#3364).
 */
export const validationRequest = ({ waiting, validated, reviewer, repository, number }) =>
  `@${reviewer} must \`/validate\` the change to the architecture listed below${validated === null ? '' : `, which is new since the last validation, at ${validated}`}.\n\n` +
  `${changeText(waiting)}\n\n` +
  `Ping @${reviewer} and explain why the changes listed above are needed. ` +
  `Assume @${reviewer} has read nothing else of this pull request: not its description, its diff, its issue or its ticket. ` +
  `So explain it step by step, giving all the context it needs, so that your comment alone is enough for @${reviewer} to decide whether to validate them. ` +
  'Also list all changes to plugin hooks and exports in your comment, using code diff blocks. ' +
  `Above each block, link its file's diff: \`[<path>](https://github.com/${repository}/pull/${number}/files#diff-<sha256 of path>)\`.`

/** The answer to `/validate`, which keeps the commit it validated for the checks to come. */
export const validationReply = sha => `Validated: the exports, commands and dependencies of the packages as of ${sha}.\n\n<!-- architecture-validated: ${sha} -->`

/** The commit validated last, by the pull request's `comments` (oldest first): `null` when none was. */
export function validatedCommit(comments) {
  // Only the workflow's own answers: anyone can write the mark
  const marks = comments.filter(comment => comment.user?.login === BOT).map(comment => MARK.exec(comment.body)?.[1]).filter(Boolean)
  return marks.at(-1) ?? null
}

/** GitHub shows no summary of a run over 1 MiB. */
const SUMMARY_LENGTH = 200_000

/** Prints `text`, on the run's page too. */
function say(text) {
  console.log(text)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text.length > SUMMARY_LENGTH ? `${text.slice(0, SUMMARY_LENGTH)}\n\n(cut: the log has all of it)` : text}\n\n`)
}

const gh = (...args) => execFileSync('gh', ['api', ...args], { encoding: 'utf8', maxBuffer: MAX_BUFFER, stdio: ['ignore', 'pipe', 'inherit'] })

/** The check: whether it passes. */
async function lintChange({ repository, number, baseRef, head, reviewer }) {
  const git = gitIn(ROOT)
  const base = 'refs/architecture/base'
  git('fetch', '--quiet', 'origin', `+refs/heads/${baseRef}:${base}`, head)
  const change = await architectureChange(ROOT, base, head)
  if (needsNone(change)) {
    say(['No export, plugin hook or command changes, and no package gains a dependency that counts: nothing to validate.', changeText(change)].filter(Boolean).join('\n\n'))
    return true
  }

  const sha = validatedCommit(JSON.parse(gh('--paginate', '--slurp', `repos/${repository}/issues/${number}/comments?per_page=100`)).flat())
  let validated = null
  if (sha !== null) {
    try {
      git('fetch', '--quiet', 'origin', sha)
      validated = await architectureChange(ROOT, base, sha)
    } catch (error) {
      say(`The change validated at ${sha} cannot be read any more, so it counts for nothing: ${error.message}`)
    }
  }
  const waiting = unvalidated(change, validated)
  if (needsNone(waiting)) {
    say(`@${reviewer} validated this change to the architecture, at ${sha}.\n\n${changeText(change)}`)
    return true
  }
  say(validationRequest({ waiting, validated: validated === null ? null : sha, reviewer, repository, number }))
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
  if (command === 'lint-change' && args.length === 0) {
    if (!(await lintChange({ ...pullRequest, baseRef: env.BASE_REF, head: env.HEAD_SHA, reviewer: env.REVIEWER }))) process.exitCode = 1
  } else if (command === 'lint-change' && args.length === 2) {
    // In any checkout, the change between two commits: no pull request, so no `/validate` is looked at
    console.log(changeText(await architectureChange(process.cwd(), ...args)) || 'No change to the architecture.')
  } else if (command === 'validate') {
    await validate({ ...pullRequest, comment: env.COMMENT })
  } else throw new Error('Usage: node scripts/architecture-check.mjs lint-change [<base> <head>] | validate')
}
