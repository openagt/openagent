import { resolve } from 'node:path'
import { projectRoot } from '../folder/own-folder.js'
import { INSTALLED_SKILLS_ENV, PLUGINS_WITHOUT_ENV, PROFILE_ENV, PROJECT_SKILLS_ENV } from './names.js'
import { Refused, UsageError, inRepo, runCommandLine, helpRows, helpText, type Command } from '@openagt/command'
import { folderPartFor } from './folder-part.js'
import { CALLER_ENV, callerFromEnv } from '@openagt/team'
import { LEAST_CONTEXT_CAP } from '../session-options.js'
import { sessionsHomeOf } from '@openagt/local-data'
import { errorMessage, nodeGitRunner, type GitRunner } from '@openagt/git'
import { DEFAULT_CONTEXT_CAP } from '../context-cap.js'
import { UnknownAgent, agentNames, agentProviders } from '../agents.js'
import { GIT_ACCOUNT_ENV, detachResume, detachSession, profileLoginFor, readyToRun, resumeProject, runProject, type SpawnedResume } from './runner.js'
import type { SessionRequest, SessionResult } from './session.js'
import { anyPick, profileNamed, sessionProfile, sessionPicksNamed } from './profile.js'
import { hasImage, hasFile } from '@openagt/agent-driver'
import { DISTRIBUTION_ENV, loadHandedDown, type PackagePlugins, type Plugins } from '@openagt/plugins'
import { NO_PUBLISH } from './records.js'
import { givenLine, parseWithTexts, readRunLine } from './run-line.js'

/**
 * The command line: JSON on stdout, one line for a person on stderr, and the exit code says how
 * it went — 0 for a result, 1 for a refusal or a failure, 2 for a command that could not be read.
 * The same contract as the skills' commands, so a person and a dashboard read it the same way.
 */

export const USAGE = `usage: agent-runner <command>

${helpRows([
  ['run <prompt> [--model <id>] [--effort <level>] [--driver <agent>] [<option>…]', `one session of <prompt> in its own copy, now, recorded; on the agent provider --driver names among those of OpenAgent's distribution (claude-code, codex), else its first, on the agent provider's own default model unless --model names one`],
  ['run --detach <prompt>', `the same session in its own process, answered at once with its id`],
  ['run --resume <id> [<text>] [--answer <label>] [--publish <commit|branch|pr|merge|nothing>]', `continue an ended session: the same record, its agent provider session resumed; the text as the next prompt, or the answer to the question it ended on; with --publish, the session takes its work that far from here on, or, with nothing, only as far as its prompts ask; at its record's level without it`],
  ['run --resume <id> … --model <id> [--effort <level>]', `the session goes on with that model from here on, in the same conversation, on its agent provider, at the model's own effort unless --effort names one; --effort alone keeps the model; its record keeps them, and a later resume goes on with them`],
  ['run --resume <id> --inbox', `continue an ended session with what was said to it while no process of it worked, in the order it came; nothing waiting, it does nothing`],
  ['run --detach --resume <id> …', `the same continuing in its own process, answered at once`],
  ['run --resume <id> … --automation <name>', `kept on the session's record with the time, until its next resume: an automation that resumed it, which counts the session as its own; its log says the scheduler went on with it`],
  ['run --resume <id> … --automation <name> --plugin <plugin>', `the plugin whose skill gives the automation, kept with it: the session goes on with that plugin's skills and steps, switched on where the session is or not`],
  ['check [--driver <agent>]', `whether a session can start here: the agent provider's CLI installed and signed in, and its warnings; what this computer's host answers before a Start`],
  'Options of run:',
  ['--context <tokens|full>', `with --context, the session holds that many tokens of conversation (at least ${LEAST_CONTEXT_CAP}) before its agent provider compacts it, or with full the model's whole window; ${DEFAULT_CONTEXT_CAP} without it, which a model with a smaller window never reaches. Claude Code takes it as --autocompact, Codex as model_auto_compact_token_limit. The record keeps it, and a resumed session goes on with it, or with the one its --resume names`],
  ['--publish <commit|branch|pr|merge>', 'with --publish, the agent is told, in one sentence after the prompt, how far to take its work when it finishes: commit it, and from there push its branch, open its pull request, or set the request to merge once its checks pass; without it the prompt goes as written, and nothing is committed or published unless the prompt asks'],
  ['--attach <text>', `with --attach, the agent is handed <text> with the prompt, after it and before the --publish sentence, and with no later message; the session's record keeps it apart from the prompt, which alone names the session`],
  ['--task <text>', `with --task, a session of a slash command alone is named after <text>, the one task it is started for, as it starts, not from its report at the end; the agent is told nothing of it`],
  ['--item <text>', `with --item, once per item, a session of a slash command alone is named after the command and the items it works on, as it starts, not from its report at the end: the tickets the scheduler hands /plan-tickets; the agent is told nothing of them`],
  ['--image <name>', `with --image, once per image, the prompt (a resume's text too), which may then be empty, goes with the image this computer keeps under <name> in its image store (~/.openagent-images, or $XDG_CONFIG_HOME/openagent-images), and the agent looks at it with the prompt alone; the session's record names it`],
  ['--file <name>', `with --file, once per file, the prompt (a resume's text too), which may then be empty, goes with the file of any kind this computer keeps under <name>, <sha256>/<its name>, in its file store (~/.openagent-files, or $XDG_CONFIG_HOME/openagent-files): the agent is told, after the prompt, where it is, and reads it there; the session's record names it`],
  ['--base <ref>', `with --base, the session's branch starts from <ref> instead of origin's default branch; refs/remotes/origin/<branch> is that branch as origin has it, fetched first`],
  ['--pr-base <branch>', `with --pr-base, the --publish sentence names <branch> as the branch its pull request goes into, instead of origin's default branch`],
  ['--branch <name>', `with --branch, the session works on <name>, a branch that exists, such as a person's pull request's, instead of a fresh one`],
  ['--in-folder', `with --in-folder, the session works in the project's own folder, on the branch it has out and beside what is uncommitted there, instead of a copy and a branch of its own; nothing of the session is put among the project's files`],
  ['--for <thread>', `with --for, the session's record names what it was started for, a thread's address on the git host, so the next call there finds it`],
  ['--automation <name>', `the automation the session is of, by its name: its log says the scheduler started it (on a resume, went on with it)`],
  ['--called-by <login>', `with --automation, whose words on the git host called for the session, by their username: its log says the scheduler started it (went on with it) for their comment`],
  ['--scheduled', `with --automation, nobody asked for the session, neither a person nor someone's words: it is the automation's own, and its record keeps the automation, so a list shows the scheduler's clock for it, not a person`],
  ['--by-agent', `with --called-by, that username is an agent's account, no person's: the session's record keeps it, so a list shows a clock on the picture of the person the session is for, and names the account`],
  ['--repos <folders>', `with --repos, each git repository among <folders>, one per line, is copied into the session's folder (below); a branch after a tab on its line is the branch of its origin the copy starts from`],
  ['--projects <json>', `with --projects, a JSON list of { "name", "dir" }, the agent may bring each of those projects into the session itself: \`branches add <name>\` copies one into the session's folder`],
])}

${helpText(`In the sessions home (~/.openagent-sessions, or $XDG_CONFIG_HOME/openagent-sessions) a session has no project: it works in a folder of its own there, <home>/<id>, with no git, kept when it ends; its record is kept with the other sessions' in the personal folder, and --base, --pr-base and --branch are refused. Each repo given with --repos is a clone in it, <home>/<id>/<repo's folder name>, on a new branch agent-<id>, its origin the repo's own (none when the repo has none); the session's record names them, and a resumed session goes on with the same ones; a resume given --repos with its text adds those, copied as the session goes on, and its prompt is followed by where they are. A session in a project given --repos has the same folder for the copies alone, its own work being in its copy of the project, and its prompt is followed by where the copies are. The --publish sentence names the copies too: one level holds for the project and for each copy the agent changed.`)}

${helpText(`A session is on an agent profile (a name and a saved set of session options, kept with the person in their folder), the one OPENAGENT_PROFILE names, else Default; its options are the session's where the session picked none: at the git host its login, unless OPENAGENT_GIT_ACCOUNT names the pick for that session, on Claude and Codex the accounts it ticks, the plugins it goes without and the project's own skills it names. The record keeps the agent profile and the login, and a resumed run goes on with them, on the agent profile as it stands then. An account this computer cannot use at the git host stops the session before it starts, naming it, and so does an agent profile that ticks only accounts this computer does not have.`)}

${helpText(`A session's picks, for that session alone: OPENAGENT_PLUGINS_WITHOUT names enabled plugins it goes without, their names separated by commas, so it gets none of their skills and none of their steps: set to nothing, none of them; unset, its agent profile's; OPENAGENT_PROJECT_SKILLS says which of the project's own skills (.agents/skills/<name>, .claude/skills/<name>) stay in its copy: all, none, or their names separated by commas, the others left out of that copy by git's sparse checkout, nothing committed; unset, its agent profile's, and all when that names none. The record keeps the picks, and a resumed session goes on with them.`)}

${helpText(`A session's agent provider loads the person's own setup, as when started by hand; in the project's .agent-runner/config.yml, each part is left out with its own line under \`personal:\`, so a session does the same job on every computer. The file is this computer's: keep it out of git (this tool hides .agent-runner/ from git once a session has started here).`)}
${helpRows([
  ['personal:', ''],
  ['  memory: off', `Claude Code's auto-memory; Codex's memories; OpenCode's notes on you`],
  ['  connectors: off', `your claude.ai connectors; Codex's apps and plugins; nothing of OpenCode's, whose MCP servers go with skills (\`check\` warns)`],
  ['  skills: off', `Claude Code: your user settings (effort, model, hooks, a login through apiKeyHelper or env), the skills synced from your claude.ai account, ~/.claude/CLAUDE.md, ~/.claude/skills.\nCodex: ~/.codex/AGENTS.md, ~/.codex/skills, ~/.codex/config.toml (with a model provider or login set there) and its memories, so Codex's memory stays on only with skills on too (\`check\` warns).\nOpenCode: ~/.config/opencode (its settings, MCP servers, commands and skills; your logins stay), ~/.claude/CLAUDE.md, ~/.claude/skills.\nCodex and OpenCode load skills in ~/.agents/skills either way; with skills off, \`check --driver <agent>\` warns about them.`],
])}

${helpText('JSON on stdout. Exit code 1 for a refusal or a failure (the reason on stderr), 2 for a usage error.')}`

export interface CliIo {
  cwd: string
  stdout: (line: string) => void
  stderr: (line: string) => void
}

export async function runCli(argv: string[], io: CliIo, git: GitRunner = nodeGitRunner()): Promise<number> {
  return runCommandLine(await givenLine(argv), io, { program: 'agent-runner', usage: USAGE, commands: COMMANDS }, io, git)
}

/**
 * The plugins this process works with: those of the distribution that started it, which hands itself down to every
 * process it starts ({@link DISTRIBUTION_ENV}). With none handed down, the command is refused before anything is
 * written: without its distribution's modules a session has no copy to work in.
 */
async function handedDown(): Promise<Plugins> {
  const plugins = await loadHandedDown()
  if (plugins) return plugins
  const line = `no distribution was handed down to this process (${DISTRIBUTION_ENV}): a session goes through the modules of the OpenAgent that starts it`
  throw new Refused({ ok: false, reason: 'no-distribution', detail: line }, line)
}

/** `--driver`, refused as a usage error when it names no agent provider of `plugins`. */
async function knownAgent(plugins: PackagePlugins, driver: string | undefined): Promise<void> {
  if (driver === undefined) return
  const agents = await agentProviders(plugins)
  if (agents.length === 0) throw new UsageError(new UnknownAgent(driver, agents).message)
  if (!agents.some(agent => agent.id === driver)) throw new UsageError(`unknown driver "${driver}"; the drivers are ${agentNames(agents)}`)
}

const COMMANDS: Record<string, Command<[CliIo, GitRunner]>> = {
  async run(args, io, git) {
    const { positionals, values, publish, noLevel, calledBy, context, images, files, projects } = readRunLine(args)
    const repo = await project(io.cwd, git)
    const driver = values.driver
    const missing = (await Promise.all(images.map(async name => ((await hasImage(name)) ? undefined : name)))).find(name => name !== undefined)
    if (missing !== undefined) throw new UsageError(`the image ${missing} is not kept on this computer`)
    const absent = (await Promise.all(files.map(async name => ((await hasFile(name)) ? undefined : name)))).find(name => name !== undefined)
    if (absent !== undefined) throw new UsageError(`the file ${absent} is not kept on this computer`)
    // A session with no project works in a folder with no git: no branch to start from or work on. What it publishes is its
    // copies of repos, the ones it is given and the ones it brings in (`branches add`), which its level makes ready as they come.
    const noProject = (await sessionsHomeOf(repo)) !== undefined
    if (noProject) {
      const gitFlag = (['base', 'pr-base', 'branch'] as const).find(flag => values[flag] !== undefined)
      if (gitFlag !== undefined) throw new UsageError(`--${gitFlag} is for a session in a project: a session with no project has no git`)
      if (values['in-folder']) throw new UsageError('--in-folder is for a session in a project: a session with no project works in a folder of its own')
    }
    // The repos a session has as context, in a project or with none, one folder per line, each copied into the session's folder;
    // after a tab, the branch of its origin its copy starts from.
    const given = (values.repos ?? '').split('\n').map(line => line.split('\t').map(part => part.trim())).filter(([folder]) => folder)
    const bases = new Map(given.flatMap(([folder, base]) => (base ? [[resolve(folder!), base] as const] : [])))
    // The account at the git host picked for this session, by whoever started the session: in the environment ({@link GIT_ACCOUNT_ENV}).
    const gitAccount = process.env[GIT_ACCOUNT_ENV]?.trim() || undefined
    if (gitAccount !== undefined && values.resume !== undefined) throw new UsageError(`${GIT_ACCOUNT_ENV} is for a new session: a session continues as the account its record names`)
    // The profile the session is on, by its id, in the environment too ({@link PROFILE_ENV}); a resumed session goes on with the one its record names.
    const profile = fromEnvironment(profileNamed)
    if (process.env[PROFILE_ENV]?.trim() && values.resume !== undefined) throw new UsageError(`${PROFILE_ENV} is for a new session: a session continues on the agent profile its record names`)
    // The session's picks, in the environment the same way; a resumed session goes on with the ones its record keeps.
    const picks = fromEnvironment(sessionPicksNamed)
    // On a computer shared by a team, who the session is for, by whoever started it ({@link CALLER_ENV}); a resumed session goes on for the one its record names.
    const caller = callerFromEnv(process.env)
    if (caller !== undefined && values.resume !== undefined) throw new UsageError(`${CALLER_ENV} is for a new session: a session goes on for the person its record names`)
    if (anyPick(picks) && values.resume !== undefined) throw new UsageError(`${PLUGINS_WITHOUT_ENV}, ${PROJECT_SKILLS_ENV} and ${INSTALLED_SKILLS_ENV} are for a new session: a session continues with the picks its record names`)
    if (picks.project !== undefined && noProject) throw new UsageError(`${PROJECT_SKILLS_ENV} is for a session in a project: a session with no project has no project skills`)
    const plugins = await handedDown()
    await knownAgent(plugins, driver)
    const named = given.length > 0 ? await folderPartFor(plugins, 'The session is given repos (`--repos`)').nameRepos(given.map(([folder]) => folder!)).catch((err: unknown) => {
      const line = errorMessage(err)
      throw new Refused({ ok: false, reason: 'not-a-repo', detail: line }, line)
    }) : undefined
    // Said with no folder, the session has none of the repos its profile gives it.
    const repos = values.repos !== undefined ? (named ?? []).map(repo => (bases.has(repo.from) ? { ...repo, base: bases.get(repo.from)! } : repo)) : undefined
    // A person's session is refused before it spends a copy when its agent provider cannot start;
    // a scheduler asks the same before it marks, and a resumed session's agent already ran once here.
    if (values.resume === undefined && values.id === undefined) {
      // The session's account, or its profile's: an account this computer cannot use stops the session here, naming it.
      const login = gitAccount ?? (await profileLoginFor(plugins, repo, await sessionProfile(profile, plugins.settings, io.stderr)))
      const ready = await readyToRun(plugins, repo, driver, { ...(login !== undefined ? { login } : {}), on: { profile, caller, settings: plugins.settings } })
      if (ready.problems.length > 0) throw new Refused({ ok: false, reason: 'not-ready', ...ready }, ready.problems.join(' '))
    }

    if (values.resume !== undefined) {
      const resume: SpawnedResume = {
        id: values.resume,
        ...(positionals[0] !== undefined ? { text: positionals[0] } : {}),
        ...(values.answer !== undefined ? { answer: values.answer } : {}),
        ...(values.inbox ? { inbox: true as const } : {}),
        ...(images.length > 0 ? { images } : {}),
      ...(files.length > 0 ? { files } : {}),
        ...(files.length > 0 ? { files } : {}),
        ...(values.model !== undefined ? { model: values.model } : {}),
        ...(values.effort !== undefined ? { effort: values.effort } : {}),
        ...(values.automation !== undefined ? { automation: values.automation } : {}),
        ...(values.plugin !== undefined ? { plugin: values.plugin.trim() } : {}),
        ...(calledBy !== undefined ? { calledBy } : {}),
        ...(publish !== undefined ? { publish } : noLevel ? { publish: NO_PUBLISH } : {}),
        ...(repos !== undefined ? { repos: repos.map(repo => repo.from) } : {}),
        ...(context !== undefined ? { context } : {}),
      }
      if (values.detach) return { ok: true, detached: true, ...(await detachResume(repo, resume)) }
      return answered(await resumeProject(repo, { ...resume, log: io.stderr }, { plugins }))
    }
    // What the session is asked, the same whether it goes on in this process or in one of its own.
    const asked: SessionRequest & { driver?: string } = {
      // A new session's line has its prompt: it is read so.
      prompt: positionals[0]!,
      ...(values.model !== undefined ? { model: values.model } : {}),
      ...(values.effort !== undefined ? { effort: values.effort } : {}),
      ...(context !== undefined ? { context } : {}),
      ...(driver !== undefined ? { driver } : {}),
      ...(publish !== undefined ? { publish } : {}),
      ...(values.attach !== undefined ? { attached: values.attach } : {}),
      ...(values.task !== undefined ? { task: values.task } : {}),
      ...(values.item !== undefined ? { items: values.item } : {}),
      ...(images.length > 0 ? { images } : {}),
      ...(files.length > 0 ? { files } : {}),
      ...(values.base !== undefined ? { base: values.base } : {}),
      ...(values['pr-base'] !== undefined ? { prBase: values['pr-base'].trim() } : {}),
      ...(values.branch !== undefined ? { branch: values.branch.trim() } : {}),
      ...(values['in-folder'] ? { inFolder: true as const } : {}),
      ...(values.for !== undefined ? { for: values.for.trim() } : {}),
      ...(values.automation !== undefined ? { automation: values.automation } : {}),
      ...(calledBy !== undefined ? { calledBy } : {}),
      ...(values.scheduled && values.automation !== undefined ? { scheduled: values.automation } : {}),
      ...(values['by-agent'] && calledBy !== undefined ? { startedBy: calledBy } : {}),
      ...(repos !== undefined ? { repos } : {}),
      ...(projects !== undefined ? { projects } : {}),
    }
    if (values.detach) return { ok: true, detached: true, ...(await detachSession(repo, asked)) }
    return answered(
      await runProject(repo, {
        ...asked,
        ...(anyPick(picks) ? { picks } : {}),
        ...(values.id !== undefined ? { id: values.id } : {}),
        ...(values.started !== undefined ? { startedAt: new Date(values.started).toISOString() } : {}),
        ...(values.mark ? { mark: true } : {}),
        ...(gitAccount !== undefined ? { gitAccount } : {}),
        ...(caller !== undefined ? { caller } : {}),
        ...(profile !== undefined ? { profile } : {}),
        log: io.stderr,
      }, { plugins }),
    )
  },

  async check(args, io, git) {
    const { values } = parseWithTexts(args, { driver: { type: 'string' } }, 0)
    const repo = await project(io.cwd, git)
    const plugins = await handedDown()
    await knownAgent(plugins, values.driver)
    return { ok: true, ...(await readyToRun(plugins, repo, values.driver)) }
  },
}

/** A session's outcome as `run` answers it: ok when the session ended done, or waiting on a question. */
function answered(outcome: SessionResult): { ok: boolean } & SessionResult {
  return { ok: outcome.status === 'done' || outcome.status === 'waiting', ...outcome }
}

/** What `read` reads off the environment; a value it cannot read is a command line that cannot be read. */
function fromEnvironment<T>(read: () => T): T {
  try {
    return read()
  } catch (err) {
    throw new UsageError(errorMessage(err))
  }
}

/**
 * The project the working directory belongs to, even from inside a copy under `.branches/`;
 * or the sessions home, from it or from a session's folder in it: the sessions with no project.
 */
async function project(cwd: string, git: GitRunner): Promise<string> {
  const sessions = await sessionsHomeOf(cwd)
  if (sessions !== undefined) return sessions
  return inRepo(() => projectRoot(cwd, git))
}
