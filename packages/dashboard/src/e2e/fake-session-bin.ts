// A session's process in the E2E stories and the demo (see README.md): the scripted host
// (`fake-sessions.ts`) spawns it detached, as sessions' host spawns `agent-runner run`, with
//
//   node <this file> run <id>        a fresh session: PROMPT, DRIVER, MODEL, PUBLISH in its environment, and
//                                    IN_FOLDER for one that works in the project's own folder
//   node <this file> continue <id>   a resume: TEXT or ANSWER, and PUBLISH
//
// and it does what `agent-runner run` does, offline: it makes the session's copy (none for a session in the project's folder), drives
// agent-driver's scripted FakeDriver with the real session log and the real inbox, records the
// session through the `logs` skill, and reclaims the copy by the branches
// rule. So every file the dashboard reads is written by the same code a real session writes it with;
// only the coding agent is scripted.
//
// The prompt scripts the agent, by the words in it:
//   "hold"    the session waits for `<own folder>/.openagent/go` before its first turn, so a story
//             can act on a session that is certainly still working;
//   "ask"     the first turn ends on a question, so the session ends `waiting`; with "questions", on
//             several asked at once;
//   "commit"  the session commits a file, so its branch holds work to push;
//   "edit"    the session's coding agent reads the copy's README.md and adds a line to it, each a
//             call that names the file by its whole path, as Claude Code's do;
//   "agents"  the session's coding agent starts subagents of its own, one of which fails, and the session
//             keeps working until it is stopped; "many" starts more of them;
//   "background" the session's coding agent leaves the test run going in the background and waits on
//             it, until `<own folder>/.openagent/go` (the session passes) or it is stopped;
//   "leave"   the session's coding agent leaves a small web server running in the background, as a
//             session that shows a mock does, and ends: the server lives on, marked with the session's
//             id, until it is stopped or the project's folder is gone (#2608);
//   "fails"   the session fails;
//   "images"  the session's coding agent makes two images in the copy, logo.svg and chart.png, with
//             one command, reads a screenshot it then deletes, and names both images in its
//             reply, by their whole paths and by their names, the chart once more by a link as
//             ChatGPT hands over a file (`sandbox:`), beside a badge on the web and
//             OpenAgent's marks of Claude Code and Codex; with "unfinished", it waits for
//             `<own folder>/.openagent/go` before its reply, so its turn is certainly still going on;
//   "scratch" the session's coding agent keeps a log and a screenshot in its session's scratch folder,
//             the TMPDIR agent-runner gives its commands, and names the screenshot by its whole path;
//   "design"  the session's coding agent puts a design with the designs command, its design.json first,
//             then its boards one by one, as the designs skill asks; with "unfinished", it waits for
//             `<own folder>/.openagent/go` before its last board, so it is certainly still writing it;
//   "commented on the design"  a person asked about a design from its canvas (`@openagt/designs`'s
//             message): the coding agent puts a board answering it, beside the one asked about,
//             and answers in the comment's thread, with the real designs command. Asked for
//             another try at it ("Rethink this"), it does the same in another colour.
import { existsSync } from 'node:fs'
import { SESSION_ID_ENV, agentBranchName, isInFolder, leaveFolder, openInFolder, openScratch, copyPath } from '@openagt/sessions/folder'
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { hostname, tmpdir } from 'node:os'
import { execFile, spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { crc32, deflateSync } from 'node:zlib'
import { BACKGROUND_WAITS, Told, acquireSessionLock, releaseSessionLock, workedIn, listenForPause, parkForRestart, pausable, addedLine, findSession, readDiary, writeSession, NAME_FILE_ENV, givenName, parseSessionCard, type AnyDiaryLine, type SessionCard } from '@openagt/sessions'
import { isPublish, type Publish } from '@openagt/sessions'
import { FakeDriver, loadedEvents, isPidAlive, appendInbox, attachments, readInbox, logDiaryFile, startEvent, type PromptExtras, type DriverEvent, type LogEndStatus, type Question, type SessionLog, continuationPrompt, FOR_RESTART } from '@openagt/agent-driver'
import { attachCopy, createCopy, reclaimWorktree } from '@openagt/git-branches'
import { nodeGitRunner, worktreeBranch } from '@openagt/git'
import { OPENAGENT_DIR } from '@openagt/plugins'
import { sessionsHome } from '@openagt/local-data'
import { parseQuestion, QUESTION_TAG } from '@openagt/ask/question'
import { CART_DESIGN, designJsonOf } from './demo-designs.js'

/** The conversation the scripted agent says each turn goes to, as FakeDriver names it. */
const FAKE_SESSION = 'fake-session'

const QUESTION = { title: 'Which way?', options: [{ label: 'Left', detail: 'the short way' }, { label: 'Right' }], recommended: 'Left' }
/** The questions asked with it where the prompt says "questions", as an agent's own question tool asks several at once: together taller than a page. */
const ASKED_WITH: Question['next'] = [
  {
    title: 'How should people sign in?',
    options: [
      { id: 'opt:0', label: 'Email link', detail: 'No password to keep. How it works: https://example.com/email-link' },
      { id: 'opt:1', label: 'Password', detail: 'Works without email, and needs a page to reset it.' },
    ],
    recommended: 'opt:0',
  },
  {
    title: 'Which pages need a login?',
    multi: true,
    options: [
      { id: 'opt:0', label: 'Checkout', detail: 'Guests can no longer buy.' },
      { id: 'opt:1', label: 'Orders', detail: 'Each person sees only their own.' },
      { id: 'opt:2', label: 'Account', detail: 'Their address and their cards.' },
    ],
  },
  {
    title: 'Which look should `login.html` have? The mocks are at https://example.com/mocks.',
    options: [
      { id: 'opt:0', label: 'Plain', detail: 'A form on a white page.' },
      { id: 'opt:1', label: 'Split', detail: 'The form on the left, a picture of the shop on the right.' },
    ],
  },
]
/** The question a message ends on, with the ones asked with it. */
const questionIn = (said: string) => (text: string): Question | undefined => {
  const question = parseQuestion(text)
  return question && said.includes('questions') ? { ...question, next: ASKED_WITH } : question
}

const [mode, sessionId] = process.argv.slice(2)
const repo = process.cwd()
const git = nodeGitRunner()
/** The session's own folder: its copy, or for one that works in the project's folder, the plain folder in its place. */
const OWN = copyPath(repo, sessionId ?? '')
/** What a session that holds waits for (the harness's `release`). */
const GO = join(OWN, OPENAGENT_DIR, 'go')

/** Why a session that fails failed. */
const FAILURE = 'Chrome did not start'
/** The subagents an `agents` session's coding agent starts inside its session: its name, whether it is still at work, ended or failed, and how many seconds it works first. */
const CALL_SUBAGENTS: Array<[string, 'working' | 'ended' | 'failed', number]> = [
  ['Find colours written by hand', 'working', 0],
  ['Settings page in dark', 'ended', 14],
  ['Map the order table', 'failed', 5],
]
/** What "many" adds: ended ones, so the list holds more than it shows at once. */
const MORE_SUBAGENTS = ['Order table contrast', 'Dark images for the avatars', 'Focus rings in dark', 'Charts in dark', 'Email preview in dark', 'Print styles', 'Docs for the switch', 'Changelog line']
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

/** What a `background` run does before it holds: its prompt, the test run it leaves going in the background, and its wait on it. */
async function startInBackground(prompt: string, log: SessionLog, extras: PromptExtras): Promise<void> {
  const command = 'pnpm test > /tmp/test.log 2>&1; echo exit=$?'
  await log.record(startEvent(prompt, extras))
  await log.record({ type: 'action', label: 'Bash', detail: command, summary: 'Run the whole suite', id: 'toolu_tests' })
  await log.record({ type: 'output', id: 'toolu_tests', text: 'Command running in background with ID: b1. You will be notified when it completes.' })
  await log.record({ type: 'text', text: 'The whole suite takes about 15 minutes. I will check its result when it finishes.' })
  await log.record({ type: 'background', tasks: [{ id: 'b1', description: 'Run the whole suite', command, since: new Date().toISOString() }] })
}

/**
 * The server a `leave` session's agent leaves running: a page on a port the system picks, which ends
 * once the project's folder is gone (the demo's home removed), or after an hour.
 */
const LEFT_SERVER = `
const { createServer } = require('node:http')
const { existsSync } = require('node:fs')
const [, folder] = process.argv
createServer((_req, res) => res.end('A mock the demo agent left running.')).listen(0, '0.0.0.0')
setInterval(() => { if (!existsSync(folder)) process.exit(0) }, 1000)
setTimeout(() => process.exit(0), 3_600_000)
`

/** What a `leave` session's coding agent does: starts the server in the background, carrying the session's mark as agent-runner's processes do, and says so. */
async function leaveServer(prompt: string, log: SessionLog, repo: string, id: string, extras: PromptExtras): Promise<string> {
  await log.record(startEvent(prompt, extras))
  await log.record({ type: 'action', label: 'Bash', detail: 'node mock-server.js &', summary: 'Serve the mock', id: 'toolu_serve' })
  spawn(process.execPath, ['-e', LEFT_SERVER, repo], { cwd: repo, detached: true, stdio: 'ignore', env: { ...process.env, [SESSION_ID_ENV]: id } }).unref()
  await log.record({ type: 'output', id: 'toolu_serve', text: '' })
  const said = 'The mock is served in the background: open it from Left running.'
  await log.record({ type: 'text', text: said })
  return said
}

/** What an `edit` session's coding agent does: reads the copy's README.md, adds a line to it, and says so. */
async function editReadme(prompt: string, log: SessionLog, workspace: string, extras: PromptExtras): Promise<string> {
  const readme = join(workspace, 'README.md')
  const was = await readFile(readme, 'utf8')
  await log.record(startEvent(prompt, extras))
  await log.record({ type: 'action', label: 'Read', detail: readme, id: 'toolu_read' })
  await log.record({ type: 'output', id: 'toolu_read', text: was.split('\n').map((line, at) => `${at + 1}\t${line}`).join('\n') })
  await log.record({ type: 'action', label: 'Edit', detail: readme, id: 'toolu_edit' })
  await writeFile(readme, `${was.trimEnd()}\n\nEdited by the demo's agent.\n`)
  await log.record({ type: 'output', id: 'toolu_edit', text: `The file ${readme} has been updated.`, changed: [{ path: readme, added: 2, removed: 0 }] })
  const said = 'Added a line to README.md.'
  await log.record({ type: 'text', text: said })
  return said
}

/** A PNG of `width` by `height` pixels, each the colour `paint` gives it, as three bytes. */
function png(width: number, height: number, paint: (x: number, y: number) => readonly [number, number, number]): Buffer {
  const rows = Buffer.alloc((width * 3 + 1) * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) rows.set(paint(x, y), y * (width * 3 + 1) + 1 + x * 3)
  }
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4)
    length.writeUInt32BE(data.length)
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
    const sum = Buffer.alloc(4)
    sum.writeUInt32BE(crc32(body))
    return Buffer.concat([length, body, sum])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, 2, 0, 0, 0], 8)
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))])
}

/** An `images` session's chart: five blue bars on white over a grey axis. */
function barChart(): Buffer {
  const bars = [12, 19, 8, 24, 16]
  return png(400, 240, (x, y) => {
    if (y === 210 && x >= 30 && x <= 370) return [153, 153, 153]
    const at = Math.floor((x - 40) / 66)
    const inBar = x >= 40 && at < bars.length && (x - 40) % 66 < 46
    return inBar && y < 210 && y >= 210 - bars[at]! * 7 ? [37, 125, 224] : [255, 255, 255]
  })
}

/** An `images` session's screenshot: a page with a dark bar over its top and a button. */
function screenshot(): Buffer {
  return png(320, 200, (x, y) => (y < 28 ? [25, 25, 25] : x > 120 && x < 200 && y > 120 && y < 150 ? [217, 119, 87] : [245, 245, 245]))
}

/** An `images` session's logo: a red circle with a white star. */
const LOGO = '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128"><circle cx="64" cy="64" r="60" fill="#d62828"/><polygon fill="#fff" points="64,20 74.6,49.4 105.8,50.4 81.1,69.6 89.9,99.6 64,82 38.1,99.6 46.9,69.6 22.2,50.4 53.4,49.4"/></svg>\n'

/**
 * What an `images` session's coding agent does: makes logo.svg and chart.png in the copy with one
 * command, reads a screenshot it then deletes, and names the images in its reply; with
 * `unfinished`, its reply waits for `go` in the session's own folder.
 */
async function showImages(prompt: string, log: SessionLog, workspace: string, extras: PromptExtras, signal: AbortSignal): Promise<string> {
  await log.record(startEvent(prompt, extras))
  const make = "cat > logo.svg <<'EOF'\n<svg …/>\nEOF\npython3 /tmp/chart.py chart.png"
  await log.record({ type: 'action', label: 'Bash', detail: 'cat > logo.svg <<\'EOF\' <svg …/> EOF python3 /tmp/chart.py chart.png', whole: make, summary: 'Make the logo and the chart', id: 'toolu_make' })
  await writeFile(join(workspace, 'logo.svg'), LOGO)
  await writeFile(join(workspace, 'chart.png'), barChart())
  await log.record({ type: 'output', id: 'toolu_make', text: 'Wrote chart.png' })
  const shots = await mkdtemp(join(tmpdir(), 'demo-shots-'))
  const shot = join(shots, 'page.png')
  await writeFile(shot, screenshot())
  await log.record({ type: 'action', label: 'Read', detail: shot, id: 'toolu_look' })
  await log.record({ type: 'output', id: 'toolu_look', text: '', seen: [{ mediaType: 'image/png', data: (await readFile(shot)).toString('base64') }] })
  await rm(shots, { recursive: true, force: true })
  if (prompt.includes('unfinished')) {
    while (!signal.aborted && !(await exists(GO))) {
      if (!(await exists(OWN))) return ''
      await sleep(50)
    }
    if (signal.aborted) return ''
  }
  const said = [
    'I made both images. By their whole paths:',
    '',
    `![logo.svg](${join(workspace, 'logo.svg')})`,
    '',
    `![chart.png](${join(workspace, 'chart.png')})`,
    '',
    'Handed over, as ChatGPT links a file:',
    '',
    `[Download the chart (PNG)](sandbox:${join(workspace, 'chart.png')})`,
    '',
    'Your four lines:',
    '',
    '(1) ![logo](logo.svg)',
    '',
    '(2) ![npm](https://img.shields.io/npm/v/vike.svg)',
    '',
    '(3) <img src="https://cdn.jsdelivr.net/gh/openagt/openagent@main/packages/github/assets/claude.svg" width="16" height="16" alt="Claude Code"> opus-5-5',
    '',
    '(4) [![npm](https://img.shields.io/npm/v/vike.svg)](https://www.npmjs.com/package/vike)',
    '',
    'And a pull request\'s first line on Codex: <picture><source media="(prefers-color-scheme: dark)" srcset="https://cdn.jsdelivr.net/gh/openagt/openagent@main/packages/github/assets/codex-dark.svg"><img src="https://cdn.jsdelivr.net/gh/openagt/openagent@main/packages/github/assets/codex-light.svg" width="16" height="16" align="top" alt="Codex"></picture> gpt-5.5',
  ].join('\n')
  await log.record({ type: 'text', text: said })
  return said
}

/** What a `scratch` session's coding agent does: keeps a log and a screenshot in its scratch folder, its TMPDIR, and says where. */
async function keepScratch(prompt: string, log: SessionLog, id: string, extras: PromptExtras): Promise<string> {
  await log.record(startEvent(prompt, extras))
  const scratch = await openScratch(sessionsHome(), id)
  const shot = join(scratch, 'shots', 'home.png')
  await log.record({ type: 'action', label: 'Bash', detail: 'browser screenshot "$TMPDIR/shots/home.png" > "$TMPDIR/check.log"', summary: 'Take a screenshot', id: 'toolu_shot' })
  await mkdir(join(scratch, 'shots'), { recursive: true })
  await writeFile(shot, screenshot())
  await writeFile(join(scratch, 'check.log'), `${shot}\n`)
  await log.record({ type: 'output', id: 'toolu_shot', text: shot })
  const said = `The page looks right: the screenshot is at ${shot}.`
  await log.record({ type: 'text', text: said })
  return said
}

/**
 * What an `agents` session does before it holds: its prompt, a word on the plan, and its coding agent's
 * own subagents (each a `subagent` event and the steps it took).
 */
async function startSubagents(prompt: string, log: SessionLog, signal: AbortSignal, extras: PromptExtras): Promise<() => Promise<void>> {
  const write = (event: DriverEvent) => log.record(event)
  await write(startEvent(prompt, extras))
  // A look of its own first: a thought and two reads, one steps line in the chat.
  await write({ type: 'thought', text: 'Find the tokens first' })
  await write({ type: 'action', label: 'Read', detail: 'src/theme/tokens.css', id: 'toolu_own_read' })
  await write({ type: 'output', id: 'toolu_own_read', text: ':root { --bg: #fff; }' })
  await write({ type: 'action', label: 'Read', detail: 'src/account/Orders.tsx', id: 'toolu_own_orders' })
  await write({ type: 'output', id: 'toolu_own_orders', text: 'export function Orders() {}' })
  await write({ type: 'text', text: 'Three parts can go at once. I will start an agent on each and look for colours written by hand while they work.' })
  const calls = [...CALL_SUBAGENTS, ...(prompt.includes('many') ? MORE_SUBAGENTS.map((name, at) => [name, 'ended', 2 + at] as const) : [])]
  for (const [at, [name]] of calls.entries()) {
    const call = `toolu_${at}`
    await write({ type: 'action', label: 'Agent', detail: name, id: call })
    await write({ type: 'subagent', id: call, status: 'working', name, role: 'general-purpose', model: 'claude-haiku-4-5', prompt: `${name}.\nSay what you found in one paragraph.` })
    await write({ type: 'action', label: 'Read', detail: 'src/theme/tokens.css', id: `${call}_read`, subagent: call })
  }
  // Each that ends, after the seconds it works.
  return async () => {
    await Promise.all([...calls.entries()].filter(([, [, end]]) => end !== 'working').map(async ([at, [name, end, after]]) => {
      await sleep(after * 1000)
      if (signal.aborted) return
      await write({ type: 'text', text: `${name}: done.`, subagent: `toolu_${at}` })
      await write({ type: 'subagent', id: `toolu_${at}`, status: end, name })
    }))
  }
}

/** How far the session takes its work, on its card as agent-runner keeps it: the level it was given, none for `nothing`, else the one it had. */
function publishOf(given: string | undefined, had: unknown): { publish?: Publish } {
  if (isPublish(given)) return { publish: given }
  return given === undefined && isPublish(had) ? { publish: had } : {}
}

async function exists(path: string): Promise<boolean> {
  return stat(path).then(() => true, () => false)
}

/**
 * The session's record, once there: the process of its first session takes the name its starter asked
 * for before it records the session, and an answer can come sooner. agent-runner's resume waits for
 * that process the same way.
 */
async function recorded(id: string): Promise<SessionCard> {
  const until = Date.now() + 60_000
  for (;;) {
    const card = await findSession(repo, id)
    if (card) return card
    if (Date.now() > until) throw new Error(`no session ${id}`)
    await new Promise(r => setTimeout(r, 100))
  }
}

/** What the scripted agent's program says it loaded: the project's AGENTS.md, two MCP servers, one of them with no login, and the skills in the copy, the project's and the one linked in. */
async function loadedIn(workspace: string): Promise<DriverEvent> {
  const skills = join(workspace, '.claude', 'skills')
  const names = (await readdir(skills).catch(() => [])).filter(name => existsSync(join(skills, name, 'SKILL.md')))
  return loadedEvents({ cwd: workspace, system: BACKGROUND_WAITS, later: ['**/AGENTS.md'] })({ files: [join(workspace, 'AGENTS.md')], servers: [{ name: 'docs', instructions: 'Search the shop\'s documentation before you answer a question about it.\nAnswers name the page they come from.' }, { name: 'chrome-devtools' }, { name: 'linear', without: 'login' }], skills: names.map(name => ({ name, path: join(skills, name, 'SKILL.md') })) })
}

/** One start of the session in `workspace`, the project's folder for one that works there: the prompt, the log, the inbox, the record, the reclaim. */
async function session(id: string, workspace: string, prompt: string, card: Omit<SessionCard, 'status'>, continued: boolean): Promise<void> {
  const dir = join(OWN, OPENAGENT_DIR)
  const inFolder = await isInFolder(repo, id)
  // Hidden from git in this copy alone, as the runner does: a `.gitignore` of `*`, the project's own kept.
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, '.gitignore'), '*\n', { flag: 'wx' }).catch(() => {})
  // The session's lock, as agent-runner's process holds it: OpenAgent finds the sessions at work by it, to pause them for a restart.
  await acquireSessionLock(repo, id, { pid: process.pid, isAlive: isPidAlive })
  const stop = new AbortController()
  process.on('SIGINT', () => stop.abort())
  process.on('SIGTERM', () => stop.abort())
  // OpenAgent stopping to start again pauses it, as agent-runner's run is paused, and goes on with it once it is back.
  pausable(stop)

  const { id: _id, ...startCard } = card
  // The sentence its level adds, as agent-runner hands it: when the conversation does not have it yet.
  const told = Told.from(continued ? ((await readDiary(repo, id)) ?? []) : [], FAKE_SESSION)
  const publish = card.caller?.['publish']
  const level = addedLine(isPublish(publish) ? publish : undefined, undefined, undefined, inFolder)
  const added = told.newSentence(level)
  const extras = added !== undefined ? { added } : {}
  // It answers the person's words: what OpenAgent sent after them is not theirs.
  const words = (said: string): string => (level !== undefined && said.endsWith(`\n\n${level}`) ? said.slice(0, -level.length - 2) : said)
  const driver = new FakeDriver({
    respond: (said, index) => {
      if (index === 0 && !continued && words(said).includes('ask')) return `I need a decision.\n\n\`\`\`${QUESTION_TAG}\n${JSON.stringify(QUESTION)}\n\`\`\`\n`
      return `done: ${words(said)}`
    },
  })
  const codingAgentSession = await driver.start({ cwd: workspace, signal: stop.signal, log: { dir, card: { id, ...startCard }, continue: continued } })
  const log = codingAgentSession.log!
  if (!continued) {
    // Its record while it works, as agent-runner has one: a rename is kept there. It lists the session as running, so it comes
    // only once a Stop is handled and the live card is there, which a message to a working session needs.
    await log.settled()
    await writeSession(repo, { ...card, status: 'running' }, [])
  }
  // Its program says what it loaded after each prompt, as a real one does.
  const record = log.record.bind(log)
  const loaded = await loadedIn(workspace)
  log.record = async event => void (await Promise.all([record(event), ...(event.type === 'start' ? [record(loaded)] : [])]))
  // The name its starter asked for, taken beside the first turn as agent-runner takes it: the page
  // shows it for a while from the starter, and for good once the session's record has it. The scripted
  // agent asks no name of its own when the starter got none.
  const file = continued ? undefined : process.env[NAME_FILE_ENV]
  const named = file === undefined ? Promise.resolve() : givenName(file, stop.signal).then(title => (title === undefined || title === 'ask' ? undefined : log.title(title))).catch(() => {})
  let status: LogEndStatus = 'done'
  let lastText = ''
  const fansOut = prompt.includes('agents') && !continued
  const subagents = fansOut ? await startSubagents(prompt, log, stop.signal, extras) : undefined
  const waitsOnCommand = prompt.includes('background') && !continued
  if (waitsOnCommand) await startInBackground(prompt, log, extras)
  const ended = subagents?.()
  try {
    if (prompt.includes('fails')) {
      await log.record({ type: 'error', message: FAILURE })
      throw new Error(FAILURE)
    }
    if (prompt.includes('hold') || fansOut || waitsOnCommand) {
      // Working, it reads its inbox as a real session's turn does: a message at once, one for later held, and said so in its log.
      const inbox = join(dir, 'inbox.jsonl')
      const reading = readInbox(
        inbox,
        {
          steer: message => {
            const landed = { type: 'steered' as const, text: message.text, id: message.id, ...(message.added !== undefined ? { added: message.added } : {}), ...attachments(message) }
            told.heard(landed)
            void log.record(landed).then(() => reading.landed(message.id))
            return true
          },
        },
        async line => {
          const now = told.newSentence(level)
          return { words: line.text, ...(now !== undefined ? { added: now } : {}) }
        },
        event => void log.record(event),
      )
      while (!stop.signal.aborted && !(await exists(GO))) {
        // Its copy removed under it (the demo's home gone): nothing is left to release it or to write to.
        if (!(await exists(OWN))) return
        await new Promise(r => setTimeout(r, 50))
      }
      // What it held goes back to the inbox, for the prompts after its turn.
      for (const line of await reading.over()) await appendInbox(inbox, line)
    }
    if (prompt.includes('commit') && !continued) {
      await writeFile(join(workspace, 'work.txt'), `${prompt}\n`)
      await git(['add', 'work.txt'], workspace)
      await git(['commit', '-q', '-m', 'the session\'s work'], workspace)
    }
    // Its prompt is in its log already, from before it held.
    // The session asks as one with ask on asks: its message's block is its question.
    // The images its start or its resume went with, as agent-runner hands them to the agent with the prompt.
    const images = process.env['IMAGES']?.split(',').filter(Boolean) ?? []
    // And the files, which it is told the paths of.
    const files = process.env['FILES']?.split('\n').filter(Boolean) ?? []
    if (waitsOnCommand && !stop.signal.aborted) {
      await log.record({ type: 'background', tasks: [] })
      await log.record({ type: 'text', text: 'All 665 tests pass.' })
      lastText = 'All 665 tests pass.'
    }
    const leaves = prompt.includes('leave') && !continued
    if (leaves) lastText = await leaveServer(prompt, log, repo, id, extras)
    const edits = prompt.includes('edit') && !continued
    if (edits) lastText = await editReadme(prompt, log, workspace, extras)
    const pictures = prompt.includes('images') && !continued
    if (pictures) lastText = await showImages(prompt, log, workspace, extras, stop.signal)
    const scratches = prompt.includes('scratch') && !continued
    if (scratches) lastText = await keepScratch(prompt, log, id, extras)
    const answers = ASKED.test(words(prompt))
    if (answers) lastText = await answerComment(words(prompt), log, workspace, id, extras)
    const designs = prompt.includes('design') && !continued && !answers
    if (designs) lastText = await drawDesign(prompt, log, workspace, id, extras, stop.signal)
    if (!fansOut && !waitsOnCommand && !leaves && !edits && !pictures && !scratches && !designs && !answers) lastText = (await codingAgentSession.prompt(prompt, { inbox: join(dir, 'inbox.jsonl'), questionIn: questionIn(words(prompt)), ...extras, ...(continued ? { resume: true } : {}), ...(images.length > 0 ? { images } : {}), ...(files.length > 0 ? { files } : {}) })).text
  } catch {
    status = 'failed'
  }
  await ended
  if (stop.signal.aborted) status = stop.signal.reason === FOR_RESTART ? 'paused' : 'stopped'
  else if (status === 'done' && parseQuestion(lastText)) status = 'waiting'

  if (!inFolder) await log.patch({ branch: (await worktreeBranch(workspace, git).catch(() => undefined)) ?? agentBranchName(id) })
  await log.end(status, undefined, status === 'paused' ? { openagent: 'restart' } : undefined)
  // On the card before the record is copied, as agent-runner has it.
  await named
  await log.settled()

  const written = parseSessionCard(await readFile(join(dir, `${id}.json`), 'utf8'))
  const diary = (await readFile(join(dir, logDiaryFile(id)), 'utf8')).split('\n').filter(Boolean).map(line => JSON.parse(line) as AnyDiaryLine)
  if (written) await writeSession(repo, written, diary)
  if (inFolder) await leaveFolder(repo, id)
  if (status === 'paused') await parkForRestart(repo, id, [])
  else if (inFolder) {
    // Nothing to reclaim: what it did is in the project's folder.
  } else if (status !== 'waiting') await reclaimWorktree(repo, workspace, { birthBranch: agentBranchName(id), keepWork: { empty: true }, git })
  await releaseSessionLock(repo, id, process.pid)
}

/**
 * What a `design` session's coding agent does: says what it draws, puts the design's design.json with
 * the designs command, then each board, a moment apart, as a person watches them fill in; with
 * `unfinished`, its last board waits for `go` in the session's own folder. The real designs command
 * does each put: the chat draws the design's card by what the command notes of it.
 */
async function drawDesign(prompt: string, log: SessionLog, workspace: string, id: string, extras: PromptExtras, signal: AbortSignal): Promise<string> {
  const folder = `${new Date().toISOString().slice(0, 10)}_${CART_DESIGN.slug}`
  await log.record(startEvent(prompt, extras))
  await log.record({ type: 'text', text: 'I’m drawing four layouts of the cart page in a design, one board each. You can watch them fill in on the right.' })
  const json = designJsonOf({ ...CART_DESIGN, facts: { ...CART_DESIGN.facts, made: new Date().toISOString(), session: id } })
  const put = `designs put ${folder}/design.json <<'EOF'`
  await log.record({ type: 'action', label: 'Bash', detail: put, whole: `${put}\n${json}EOF`, summary: 'Put the design', id: 'toolu_design' })
  await designsCommand(['put', `${folder}/design.json`], workspace, id, json)
  await log.record({ type: 'output', id: 'toolu_design', text: JSON.stringify({ ok: true, file: `${folder}/design.json` }) })
  for (const [at, board] of CART_DESIGN.boards.entries()) {
    if (at === CART_DESIGN.boards.length - 1 && prompt.includes('unfinished')) {
      while (!signal.aborted && !(await exists(GO))) {
        if (!(await exists(OWN))) return ''
        await sleep(50)
      }
      if (signal.aborted) return ''
    } else await sleep(400)
    const command = `designs put ${folder}/${board.file} < ${board.file}`
    await log.record({ type: 'action', label: 'Bash', detail: command, summary: `Put board ${board.title}`, id: `toolu_board_${at}` })
    await designsCommand(['put', `${folder}/${board.file}`], workspace, id, board.html)
    await log.record({ type: 'output', id: `toolu_board_${at}`, text: JSON.stringify({ ok: true, file: `${folder}/${board.file}` }) })
  }
  const said = `The design is ${folder}: today’s cart, then A with the summary on the side, B with a free shipping bar, and C with big pictures.`
  await log.record({ type: 'text', text: said })
  return said
}

/** The first line of a person's ask from a design's canvas: who, the design's title, its folder. */
const ASKED = /commented on the design "(.*)" \(([^)]+)\):/

/** The designs command, as a session finds it on its PATH: its package's own. */
async function designsCommand(args: string[], cwd: string, id: string, stdin?: string): Promise<unknown> {
  const bin = join(createRequire(import.meta.url).resolve('@openagt/designs/package.json'), '..', 'bin', 'designs')
  return new Promise((resolve, reject) => {
    const child = execFile(process.execPath, [bin, ...args], { cwd, env: { ...process.env, [SESSION_ID_ENV]: id } }, (err, out, said) => (err ? reject(new Error(`designs ${args.join(' ')}: ${said || err.message}`)) : resolve(JSON.parse(out))))
    child.stdin?.end(stdin ?? '')
  })
}

/**
 * What the coding agent does with a person's ask from a design's canvas, as the designs skill asks:
 * reads the design, gets it as it is now (a person may have changed a board by hand, or renamed,
 * copied or deleted one), puts a new board beside the one asked about, the element asked about marked out in it, and answers in the
 * comment's thread. The real designs command does each.
 */
async function answerComment(prompt: string, log: SessionLog, workspace: string, id: string, extras: PromptExtras): Promise<string> {
  const [, , folder] = ASKED.exec(prompt)!
  const comment = /designs answer \S+ (\S+) </.exec(prompt)?.[1] ?? ''
  const file = /^Board: .*\((\S+\.html)\)/m.exec(prompt)?.[1] ?? ''
  const selector = /^Element: .* \((.+)\)$/m.exec(prompt)?.[1]
  await log.record(startEvent(prompt, extras))
  const step = async (n: number, summary: string, args: string[], stdin?: string): Promise<{ ok?: boolean } & Record<string, unknown>> => {
    const detail = `designs ${args.join(' ')}${stdin !== undefined ? ` < ${args[0] === 'answer' ? 'answer.md' : args[1]!.split('/').pop()}` : ''}`
    // A moment at each step, as a real agent takes far longer: the canvas is seen saying it is at work.
    await sleep(500)
    await log.record({ type: 'action', label: 'Bash', detail, summary, id: `toolu_answer_${n}` })
    const out = (await designsCommand(args, workspace, id, stdin)) as { ok?: boolean } & Record<string, unknown>
    await log.record({ type: 'output', id: `toolu_answer_${n}`, text: JSON.stringify(out) })
    return out
  }
  const shown = (await step(0, 'Read the design', ['show', folder!])) as { design: { title: string; boards: Array<{ file: string; title: string; x: number; y: number; w: number; h: number }> } & Record<string, unknown> }
  const boards = shown.design.boards
  const asked = boards.find(board => board.file === file) ?? boards[0]!
  // The design as it is now, with what the person changed in it by hand: its boards, and which boards there are.
  const got = (await step(1, 'Get the design as it is now', ['get', folder!])) as { boards?: Array<{ board?: string; file?: string }> }
  const html = await readFile(got.boards!.find(board => board.board === asked.file)!.file!, 'utf8')
  // The answer: the element asked about made the page's loudest thing, a board of its own beside the one asked about.
  // Asked for another try (the designs' "Rethink this"), it is blue this time.
  const again = /asked for another try/.test(prompt)
  const [edge, fill, ink, colour] = again ? ['#2563eb', '#dbeafe', '#1e3a8a', 'blue'] : ['#16a34a', '#dcfce7', '#14532d', 'green']
  const look = `<style>${selector ?? 'body'}{outline:3px solid ${edge}!important;outline-offset:4px;background:${fill}!important;color:${ink}!important}</style>`
  const changed = html.replace(/<\/head>/i, `${look}</head>`)
  const name = asked.file.replace(/\.html$/, '')
  const next = { file: `${name}-2.html`, title: `${asked.title.split(' · ')[0]}2 · As asked`, x: Math.max(...boards.map(board => board.x + board.w)) + 120, y: asked.y, w: asked.w, h: asked.h }
  const { boards: _boards, ...facts } = shown.design
  await step(2, 'Put the design', ['put', `${folder}/design.json`], JSON.stringify({ ...facts, boards: [...boards.filter(board => board.file !== next.file), next] }, null, 2))
  // Its own board of the last ask, should the person have changed it by hand since: read, then put over.
  if (boards.some(board => board.file === next.file)) await step(3, `Get board ${next.title.split(' · ')[0]} as it is now`, ['get', folder!, next.file])
  await step(4, `Put board ${next.title}`, ['put', `${folder}/${next.file}`], changed)
  const said = `I put ${next.title.split(' · ')[0]} beside ${asked.title.split(' · ')[0]}: ${selector !== undefined ? 'the element you picked' : 'the board'} stands out now, in ${colour}, so it is the first thing seen.`
  await step(5, 'Answer the comment', ['answer', folder!, comment], said)
  await log.record({ type: 'text', text: said })
  return said
}

async function main(): Promise<void> {
  listenForPause()
  if (mode === 'run' && sessionId) {
    const prompt = process.env['PROMPT'] ?? ''
    const inFolder = process.env['IN_FOLDER'] !== undefined
    if (inFolder) await openInFolder(repo, sessionId, git)
    const workspace = inFolder ? { path: repo } : await createCopy(repo, { sessionId: sessionId }, git)
    // The runner's mark as agent-runner's card has it: OpenAgent, back from a restart, resumes the paused sessions of this computer by it.
    const caller = { pid: process.pid, host: hostname(), runner: { host: hostname(), pid: process.pid }, workspace: workspace.path, ...(inFolder ? { options: { 'git-branches': { worksIn: 'folder' } } } : {}), ...publishOf(process.env['PUBLISH'], undefined) }
    // The coding agent named as agent-runner names it, its default when the start named none.
    await session(sessionId, workspace.path, prompt, { id: sessionId, startedAt: new Date().toISOString(), intent: prompt, driver: process.env['DRIVER'] ?? 'claude-code', ...(process.env['MODEL'] ? { model: process.env['MODEL'] } : {}), ...('branch' in workspace ? { branch: workspace.branch } : {}), caller }, false)
    return
  }
  if (mode === 'continue' && sessionId) {
    const card = await recorded(sessionId)
    const inFolder = workedIn(card) === 'folder'
    if (inFolder) await openInFolder(repo, sessionId, git)
    const workspace = inFolder ? repo : (await exists(OWN)) ? OWN : (await attachCopy(repo, { sessionId: sessionId, branch: card.branch ?? agentBranchName(sessionId) }, git)).path
    // A copy made again holds no diary: the recorded one is put back, so the log continues it.
    if (!(await exists(join(OWN, OPENAGENT_DIR, logDiaryFile(sessionId))))) {
      await mkdir(join(OWN, OPENAGENT_DIR), { recursive: true })
      await writeFile(join(OWN, OPENAGENT_DIR, logDiaryFile(sessionId)), ((await readDiary(repo, sessionId)) ?? []).map(line => JSON.stringify(line) + '\n').join(''))
    }
    const question = [...((await readDiary(repo, sessionId)) ?? [])].reverse().find(line => line.kind === 'question')
    const answer = process.env['ANSWER']
    const prompt = answer !== undefined ? continuationPrompt(String(question?.['title'] ?? ''), answer) : (process.env['TEXT'] ?? '')
    const { status: _status, endedAt: _endedAt, ...rest } = card
    const { publish: had, ...caller } = card.caller ?? {}
    await session(sessionId, workspace, prompt, { ...rest, caller: { ...caller, pid: process.pid, host: hostname(), runner: { host: hostname(), pid: process.pid }, workspace: workspace, ...publishOf(process.env['PUBLISH'], had) } }, true)
    return
  }
  throw new Error(`fake-session-bin: unknown mode ${mode}`)
}

main().catch((err: unknown) => {
  console.error(err)
  process.exitCode = 1
})
