import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { fakePlugins } from '@openagt/plugins/testing'
import { test } from 'node:test'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseInterval } from './pace.js'
import { agentsByComputer } from './room.js'
import { ableAgents, promptOf, homeAgent, automationOfPrompt, readSchedule, skillFile, skillSchedule, skillText } from './schedule.js'
import { FOUND_OPENING_OWN, ownAttached } from './check.js'
import { AGENTS as AGENT_NAMES, AGENT_LABELS, AGENT_SKILLS_DIRS, DEFAULT_AGENT, OWN_AUTOMATIONS_DIR, SESSION_SKILLS_DIR, isAgent } from './names.js'

const CLAUDE = '.claude/skills'
const AGENTS = '.agents/skills'

/** What a skill file in Claude Code's folder schedules. */
const read = (name: string, md: string) => skillSchedule(name, md, CLAUDE)

/** A skill file whose front matter ends with the lines given. */
function skill(name: string, frontMatter: string): string {
  return `---\nname: ${name}\ndisable-model-invocation: true\n${frontMatter}---\n\nDo the job.\n`
}

test("a skill's schedule names its command, its check, what the check waits for and how many agents at once; a skill with no schedule has no automation", () => {
  assert.deepEqual(read('work-queue', skill('work-queue', 'schedule:\n  when: npx queue\n  waits-for: when the queue holds a task\n  agents: 2\n')), {
    automations: [{ name: 'work-queue', when: 'npx queue', waitsFor: 'when the queue holds a task', cap: 2, dir: CLAUDE, dirs: [CLAUDE] }],
    unreadable: [],
  })
  assert.deepEqual(read('update-tickets', skill('update-tickets', 'schedule:\n  when: npx tickets due\n')).automations, [{ name: 'update-tickets', when: 'npx tickets due', cap: 1, dir: CLAUDE, dirs: [CLAUDE] }])
  // What the skill says it does goes with each of its automations; one that says nothing, or nothing a person can read, has none.
  assert.deepEqual(read('triage', skill('triage', 'description: "  Queue the ready tickets.  "\nschedule:\n  - word: quick\n    every: 6h\n  - word: consensual\n    every: 7d\n')).automations.map(c => [c.name, c.description]), [
    ['triage quick', 'Queue the ready tickets.'],
    ['triage consensual', 'Queue the ready tickets.'],
  ])
  assert.equal('description' in read('a', skill('a', 'description: [a, list]\nschedule:\n  every: 6h\n')).automations[0]!, false)
  // An automation that says what its own mode does says it over the skill's; an automation that says nothing shows the skill's, and an automation's that is no line of text is refused.
  assert.deepEqual(read('triage', skill('triage', 'description: Queue the ready tickets.\nschedule:\n  - word: quick\n    description: "  Queue the quick wins.  "\n    every: 6h\n  - word: consensual\n    every: 7d\n')).automations.map(c => [c.name, c.description]), [
    ['triage quick', 'Queue the quick wins.'],
    ['triage consensual', 'Queue the ready tickets.'],
  ])
  assert.deepEqual(read('a', skill('a', 'schedule:\n  description: Do the job.\n  every: 6h\n')).automations.map(c => c.description), ['Do the job.'])
  assert.deepEqual(read('a', skill('a', 'schedule:\n  description: "two\\nlines"\n  every: 6h\n')).unreadable, [{ skill: 'a', reason: 'description is one line of text' }])
  assert.deepEqual(read('a', skill('a', 'schedule:\n  description: [a, list]\n  every: 6h\n')).unreadable, [{ skill: 'a', reason: 'description is one line of text' }])
  assert.deepEqual(read('tickets', skill('tickets', '')), { automations: [], unreadable: [] })
  assert.deepEqual(read('notes', 'No front matter at all.\n'), { automations: [], unreadable: [] })
})

test('an automation paces by time with `every`, alone or beside a check, the keys in any order; a check written as a block, with quotes and commas or over several lines, is the check as written', () => {
  assert.deepEqual(read('plan-tickets', skill('plan-tickets', 'schedule:\n  every: 6h\n')).automations, [{ name: 'plan-tickets', every: parseInterval('6h')!, cap: 1, dir: CLAUDE, dirs: [CLAUDE] }])
  assert.deepEqual(read('plan-tickets', skill('plan-tickets', 'schedule:\n  agents: 1\n  when: npx tickets list\n  every: 30m\n')).automations, [
    { name: 'plan-tickets', when: 'npx tickets list', every: parseInterval('30m')!, cap: 1, dir: CLAUDE, dirs: [CLAUDE] },
  ])
  const check = `gh issue list --search "a, b: c" | jq '[.[] | select(.body | test("(?m)^Closes tickets/\\\\w"))]'`
  assert.deepEqual(read('update-tickets', skill('update-tickets', `schedule:\n  every: 7d\n  when: |-\n    ${check}\n`)).automations, [
    { name: 'update-tickets', when: check, every: parseInterval('7d')!, cap: 1, dir: CLAUDE, dirs: [CLAUDE] },
  ])
  // Several lines, a blank one after them, Windows line ends: the lines as written, nothing around them.
  assert.equal(read('a', skill('a', 'schedule:\n  when: |\n    one &&\n      two\n\n')).automations[0]!.when, 'one &&\n  two')
  assert.deepEqual(read('a', skill('a', 'schedule:\n  every: 6h\n  when: npx queue\n').replaceAll('\n', '\r\n')).automations, [{ name: 'a', when: 'npx queue', every: parseInterval('6h')!, cap: 1, dir: CLAUDE, dirs: [CLAUDE] }])
})

test("an automation may name the agent provider and the model its skill is made for; which agents can run an automation is whose own skills folder holds its skill, and the agent it is made for is the one it names, else Claude Code when it can, else the one that can", () => {
  assert.deepEqual(read('update-tickets', skill('update-tickets', 'schedule:\n  every: 15m\n  model: haiku\n')).automations, [{ name: 'update-tickets', every: parseInterval('15m')!, cap: 1, dir: CLAUDE, dirs: [CLAUDE], model: 'haiku' }])
  assert.deepEqual(skillSchedule('review', skill('review', 'schedule:\n  every: 1d\n  agent: codex\n  model: gpt-5.5\n'), AGENTS).automations, [{ name: 'review', every: parseInterval('1d')!, cap: 1, dir: AGENTS, dirs: [AGENTS], agent: 'codex', model: 'gpt-5.5' }])
  // Each automation of a skill with several modes says its own.
  assert.deepEqual(read('triage', skill('triage', 'schedule:\n  - word: quick\n    every: 6h\n    model: haiku\n  - word: consensual\n    every: 7d\n    agent: claude-code\n')).automations.map(c => [c.name, c.agent, c.model]), [
    ['triage quick', undefined, 'haiku'],
    ['triage consensual', 'claude-code', undefined],
  ])
  const inClaude = { dirs: [CLAUDE] }
  const inCodex = { dirs: [AGENTS] }
  const inBoth = { dirs: [CLAUDE, AGENTS] }
  assert.deepEqual([ableAgents(inClaude), ableAgents(inCodex), ableAgents(inBoth)], [['claude-code', 'opencode'], ['codex', 'opencode'], ['claude-code', 'codex', 'opencode']])
  // An automation kept on this computer is no skill: a session is handed its text, so every agent can run it.
  assert.deepEqual(ableAgents({ dirs: ['.scheduler/automations'], text: 'Tidy up.' }), ['claude-code', 'codex', 'opencode'])
  assert.deepEqual([homeAgent(inClaude), homeAgent(inCodex), homeAgent(inBoth), homeAgent({ dirs: ['.scheduler/automations'], text: 'Tidy up.' })], ['claude-code', 'codex', 'claude-code', 'claude-code'])
  // The agent its skill names, also where that agent's folder does not hold it: the tick then says so.
  assert.deepEqual([homeAgent({ ...inBoth, agent: 'codex' }), homeAgent({ ...inClaude, agent: 'codex' })], ['codex', 'codex'])
  // A skill's file, in the folder it was read from or in an agent's own.
  assert.equal(skillFile({ name: 'triage quick', dir: CLAUDE }), '.claude/skills/triage/SKILL.md')
  assert.equal(skillFile({ name: 'triage quick', dir: CLAUDE }, AGENT_SKILLS_DIRS.codex[0]), '.agents/skills/triage/SKILL.md')
  assert.deepEqual([...AGENT_SKILLS_DIRS['claude-code'], ...AGENT_SKILLS_DIRS.codex, SESSION_SKILLS_DIR, DEFAULT_AGENT, AGENT_LABELS['claude-code'], AGENT_LABELS.codex], [CLAUDE, AGENTS, CLAUDE, 'claude-code', 'Claude Code', 'Codex'])
  assert.deepEqual([isAgent('codex'), isAgent('claude-code'), isAgent('claude'), isAgent(undefined), [...AGENT_NAMES]], [true, true, false, false, ['claude-code', 'codex', 'opencode']])
})

test('a skill with several modes lists one automation per mode, each with the word the skill gets: the whole name is the automation', () => {
  const schedule = read('triage', skill('triage', 'schedule:\n  - word: quick\n    every: 6h\n  - word: consensual\n    every: 7d\n    when: npx tickets list\n'))
  assert.deepEqual(schedule, {
    automations: [
      { name: 'triage quick', every: parseInterval('6h')!, cap: 1, dir: CLAUDE, dirs: [CLAUDE] },
      { name: 'triage consensual', when: 'npx tickets list', every: parseInterval('7d')!, cap: 1, dir: CLAUDE, dirs: [CLAUDE] },
    ],
    unreadable: [],
  })
  // One automation with a word, and a list where one automation has none: both read.
  assert.deepEqual(read('triage', skill('triage', 'schedule:\n  word: quick\n  every: 6h\n')).automations.map(c => c.name), ['triage quick'])
  assert.deepEqual(read('triage', skill('triage', 'schedule:\n  - every: 1d\n  - word: quick\n    every: 6h\n')).automations.map(c => c.name), ['triage', 'triage quick'])

  assert.equal(promptOf({ name: 'triage quick' }), '/triage quick')
  // A person's prompt is filed under the automation it names with a slash, else under the one its first word is; under none when it names none.
  assert.equal(automationOfPrompt('/triage quick', schedule), 'triage quick')
  assert.equal(automationOfPrompt('/triage consensual', schedule), 'triage consensual')
  assert.equal(automationOfPrompt('  /triage quick  ', schedule), 'triage quick')
  assert.equal(automationOfPrompt('/triage', schedule), undefined, 'the skill alone is no automation when each of its automations has a word')
  assert.equal(automationOfPrompt('/triage quick', { automations: [], unreadable: [] }), undefined)
  assert.equal(automationOfPrompt('Read the docs', schedule), undefined)
  assert.equal(automationOfPrompt('triage quick', schedule), undefined, 'no slash: no skill\'s automation')
  const withQueue = { automations: [...schedule.automations, { name: 'work-queue', cap: 1, dir: '.claude/skills', dirs: ['.claude/skills'] }], unreadable: [] }
  assert.equal(automationOfPrompt('/work-queue now', withQueue), 'work-queue')
})

test('a schedule the reader cannot read gives no automation and says why, the automation named when there are several', () => {
  const why = (frontMatter: string): unknown => read('a', skill('a', frontMatter))
  const refused = (reason: string): unknown => ({ automations: [], unreadable: [{ skill: 'a', reason }] })
  assert.deepEqual(why('schedule:\n  every: 2y\n'), refused('every is a number from 1 to 9999 and a unit, m, h, d, w or mo (15m, 6h, 7d, 2w, 1mo)'))
  assert.deepEqual(why('schedule:\n  every: 100000000d\n'), refused('every is a number from 1 to 9999 and a unit, m, h, d, w or mo (15m, 6h, 7d, 2w, 1mo)'))
  assert.deepEqual(why('schedule:\n  every: 0h\n'), refused('every is a number from 1 to 9999 and a unit, m, h, d, w or mo (15m, 6h, 7d, 2w, 1mo)'))
  assert.deepEqual(why('schedule:\n  every: 15\n'), refused('every is a number from 1 to 9999 and a unit, m, h, d, w or mo (15m, 6h, 7d, 2w, 1mo)'))
  assert.deepEqual(why('schedule:\n  every: 1h\n  always: true\n'), refused('unknown key always'))
  assert.deepEqual(why('schedule:\n  waits-for: when there is work\n'), refused('it needs every or when, or both'))
  assert.deepEqual(why('schedule:\n  every: 1d\n  waits-for: when there is work\n'), refused('waits-for needs when'))
  for (const often of ['5s', '60s', '15m', '15']) assert.deepEqual(why(`schedule:\n  when: npx replies\n  check-every: ${often}\n`), refused('check-every is a number of seconds from 10 to 59 and s (15s)'), often)
  assert.deepEqual(why('schedule:\n  every: 1h\n  check-every: 15s\n'), refused('check-every needs when'))
  assert.deepEqual(why('schedule:\n  when: ""\n'), refused('when is a shell command line'))
  assert.deepEqual(why('schedule:\n  when: [npx, queue]\n'), refused('when is a shell command line'))
  assert.deepEqual(why('schedule:\n  every: 1h\n  waits-for: |\n    one line\n    and another\n'), refused('waits-for is one line of text'))
  assert.deepEqual(why('schedule:\n  every: 1h\n  agents: 0\n'), refused('agents is a whole number from 1 to 99, or by-computer'))
  assert.deepEqual(why('schedule:\n  every: 1h\n  agents: many\n'), refused('agents is a whole number from 1 to 99, or by-computer'))
  assert.deepEqual(why('schedule:\n  every: 1h\n  agents: 100\n'), refused('agents is a whole number from 1 to 99, or by-computer'))
  assert.equal(read('a', skill('a', 'schedule:\n  every: 1h\n  agents: 99\n')).automations[0]!.cap, 99)
  assert.equal(read('a', skill('a', 'schedule:\n  every: 1h\n  agents: by-computer\n')).automations[0]!.cap, agentsByComputer())
  assert.deepEqual(why('schedule:\n  every: 1h\n  word: Quick Wins\n'), refused('word is one word of lower-case letters, digits and dashes'))
  assert.deepEqual(why('schedule:\n  every: 1h\n  agent: cursor\n'), refused('agent is one of claude-code, codex, opencode'))
  assert.deepEqual(why('schedule:\n  every: 1h\n  agent: [codex]\n'), refused('agent is one of claude-code, codex, opencode'))
  assert.deepEqual(why('schedule:\n  every: 1h\n  model: opus 5\n'), refused('model is one word, the id its agent provider knows the model by'))
  assert.deepEqual(why('schedule:\n  every: 1h\n  model: ""\n'), refused('model is one word, the id its agent provider knows the model by'))
  assert.deepEqual(why('schedule:\n  every: 1h\n  model: 5\n'), refused('model is one word, the id its agent provider knows the model by'))
  assert.deepEqual(why('schedule: daily\n'), refused('an automation is a list of keys'))
  assert.deepEqual(why('schedule: []\n'), refused('the schedule is empty'))
  assert.deepEqual(why('schedule:\n'), refused('the schedule is empty'))
  // One bad automation stands the whole skill down, and the reason says which.
  assert.deepEqual(why('schedule:\n  - word: quick\n    every: 6h\n  - word: slow\n    evry: 7d\n'), refused('automation 2: unknown key evry'))
  assert.deepEqual(why('schedule:\n  - word: quick\n    every: 6h\n  - word: quick\n    every: 7d\n'), refused('two automations are named a quick'))
  // A front matter that is no YAML at all: the skill is named when it holds a `schedule`, and left alone when it holds none.
  assert.deepEqual(read('a', '---\nname: a\nschedule: [\n---\nDo.\n'), refused('the front matter is not YAML'))
  assert.deepEqual(read('a', '---\nname: a\ndescription: Use when: asked\n  schedule: later\n---\nDo.\n'), { automations: [], unreadable: [] })
})

test("the schedule is read from both folders an agent provider reads skills from, each skill once, from Claude Code's folder first, in name order; a linked skill folder is read like a plain one", async () => {
  const repo = await mkdtemp(join(tmpdir(), 'scheduler-skills-'))
  const write = async (dir: string, name: string, frontMatter: string): Promise<void> => {
    await mkdir(join(repo, dir, name), { recursive: true })
    await writeFile(join(repo, dir, name, 'SKILL.md'), skill(name, frontMatter))
  }
  try {
    assert.deepEqual(await readSchedule(repo, fakePlugins()), { automations: [], unreadable: [] }, 'no skills folder, nothing scheduled')

    await write('.agents/skills', 'work-queue', 'schedule:\n  when: npx queue\n')
    await write('.agents/skills', 'update-tickets', 'schedule:\n  every: 15m\n')
    await write('.agents/skills', 'tickets', '')
    // Only in the second folder, and first by name: the order is the names', not the folders'.
    await write('.agents/skills', 'archive', 'schedule:\n  every: 2d\n')
    await write('.agents/skills', 'broken', 'schedule:\n  every: often\n')
    // In both folders with two texts: the copy in Claude Code's folder decides.
    await write('.claude/skills', 'update-tickets', 'schedule:\n  every: 1h\n')
    // Linked from one folder into the other, the way a project shares one copy.
    await symlink(join('..', '..', '.agents', 'skills', 'work-queue'), join(repo, '.claude', 'skills', 'work-queue'))
    // Only in Claude Code's folder.
    await write('.claude/skills', 'plan-tickets', 'schedule:\n  every: 6h\n')
    // In Claude Code's folder with no SKILL.md, in the second with one: the second folder's is read.
    await mkdir(join(repo, '.claude', 'skills', 'tickets'))
    await write('.agents/skills', 'review', 'schedule:\n  every: 3d\n')
    await mkdir(join(repo, '.claude', 'skills', 'review'))
    // Not a skill: a folder with no SKILL.md, a file, and a folder whose name is no command a person types.
    await write('.claude/skills', 'Not A Skill', 'schedule:\n  every: 1h\n')
    await mkdir(join(repo, '.claude', 'skills', 'empty'))
    await writeFile(join(repo, '.claude', 'skills', 'README.md'), 'schedule:\n  every: 1h\n')

    assert.deepEqual(await readSchedule(repo, fakePlugins()), {
      automations: [
        { name: 'archive', every: parseInterval('2d')!, cap: 1, dir: AGENTS, dirs: [AGENTS] },
        { name: 'plan-tickets', every: parseInterval('6h')!, cap: 1, dir: CLAUDE, dirs: [CLAUDE] },
        // A folder with no SKILL.md in it holds no skill: Claude Code's `review` is none.
        { name: 'review', every: parseInterval('3d')!, cap: 1, dir: AGENTS, dirs: [AGENTS] },
        // Read from Claude Code's folder, and noted in the other one too, as a copy or through a link: each agent whose folder holds it can run it.
        { name: 'update-tickets', every: parseInterval('1h')!, cap: 1, dir: CLAUDE, dirs: [CLAUDE, AGENTS] },
        { name: 'work-queue', when: 'npx queue', cap: 1, dir: CLAUDE, dirs: [CLAUDE, AGENTS] },
      ],
      unreadable: [{ skill: 'broken', reason: 'every is a number from 1 to 9999 and a unit, m, h, d, w or mo (15m, 6h, 7d, 2w, 1mo)' }],
    })
    // A link to the skill's file alone counts too; a folder of that name in the other agent's folder does not.
    await mkdir(join(repo, '.agents', 'skills', 'plan-tickets'))
    await symlink(join('..', '..', '..', '.claude', 'skills', 'plan-tickets', 'SKILL.md'), join(repo, '.agents', 'skills', 'plan-tickets', 'SKILL.md'))
    await mkdir(join(repo, '.claude', 'skills', 'archive', 'SKILL.md'), { recursive: true })
    assert.deepEqual((await readSchedule(repo, fakePlugins())).automations.filter(c => c.name === 'plan-tickets' || c.name === 'archive').map(c => [c.name, c.dir, c.dirs]), [['archive', AGENTS, [AGENTS]], ['plan-tickets', CLAUDE, [CLAUDE, AGENTS]]])
  } finally {
    await rm(repo, { recursive: true, force: true })
  }
})

test("the skills the plugins on in the project give its sessions schedule automations too, which any agent provider can run and nothing here can edit; the project's own skill of a name is the project's, what could not be read of the plugins' is said, and the folders of every one of their commands are the checks', a skill with no automation's too", async () => {
  const repo = await mkdtemp(join(tmpdir(), 'scheduler-plugins-'))
  const packages = await mkdtemp(join(tmpdir(), 'scheduler-plugin-packages-'))
  const write = async (root: string, name: string, frontMatter: string): Promise<string> => {
    await mkdir(join(root, name), { recursive: true })
    await writeFile(join(root, name, 'SKILL.md'), skill(name, frontMatter))
    return join(root, name)
  }
  try {
    const skills = [
      { name: 'work-queue', dir: await write(packages, 'work-queue', 'schedule:\n  with-plugin: true\n  when: npx queue\n'), plugin: 'queue', label: 'Queue', commands: ['/pkgs/queue/bin'] },
      { name: 'update-tickets', dir: await write(join(packages, 'tickets'), 'update-tickets', 'schedule:\n  every: 15m\n'), plugin: 'tickets', label: 'Tickets' },
      // A plugin's skill that schedules nothing, and one whose folder holds no skill file: neither gives an automation. The first's command is still a check's: update-tickets' runs `tickets`.
      { name: 'tickets', dir: await write(packages, 'tickets', ''), plugin: 'tickets', label: 'Tickets', commands: ['/pkgs/tickets/bin', '/pkgs/queue/bin'] },
      { name: 'gone', dir: join(packages, 'gone'), plugin: 'gone', label: 'Gone' },
    ]
    const readSkills = async (at: string) => {
      assert.equal(at, repo, "asked of the project's folder")
      return { skills, unreadable: [{ skill: "the browser plugin's skills", reason: 'no skills today' }] }
    }
    // The project's own copy of update-tickets is the project's: it has no plugin to come and go with.
    await write(join(repo, CLAUDE), 'update-tickets', 'schedule:\n  with-plugin: true\n  every: 1h\n')
    assert.deepEqual(await readSchedule(repo, fakePlugins(), readSkills), {
      automations: [
        { name: 'update-tickets', every: parseInterval('1h')!, cap: 1, dir: CLAUDE, dirs: [CLAUDE] },
        { name: 'work-queue', when: 'npx queue', cap: 1, dir: CLAUDE, dirs: [CLAUDE, AGENTS], withPlugin: 'Queue', plugin: 'queue' },
      ],
      unreadable: [{ skill: "the browser plugin's skills", reason: 'no skills today' }],
      commandDirs: ['/pkgs/queue/bin', '/pkgs/tickets/bin'],
    })
    const queue = (await readSchedule(repo, fakePlugins(), readSkills)).automations.find(c => c.name === 'work-queue')!
    assert.deepEqual(ableAgents(queue), AGENT_NAMES, 'linked into the copy of a session on either agent')
    // An automation kept on this computer named like a plugin's skill: neither is listed, and the line says whose the name is.
    await mkdir(join(repo, OWN_AUTOMATIONS_DIR), { recursive: true })
    await writeFile(join(repo, OWN_AUTOMATIONS_DIR, 'work-queue.md'), skill('work-queue', 'schedule:\n  every: 1d\n'))
    const clashed = await readSchedule(repo, fakePlugins(), readSkills)
    assert.deepEqual(clashed.automations.map(c => c.name), ['update-tickets'])
    assert.match(clashed.unreadable.find(u => u.own)!.reason, /^the queue plugin's skill has this name too, so neither is listed/)
  } finally {
    await rm(repo, { recursive: true, force: true })
    await rm(packages, { recursive: true, force: true })
  }
})

test("an automation's prompt is its slash command; an automation kept on this computer has its name as its prompt, with no slash, and its text is handed over with it, before what its check printed", () => {
  assert.equal(promptOf({ name: 'work-queue' }), '/work-queue')
  const text = 'Answer each new comment below.\n\n- Be short.'
  const own = { name: 'answer-comments', text, cap: 1, dir: '.scheduler/automations', dirs: ['.scheduler/automations'] }
  assert.equal(promptOf(own), 'answer-comments')
  assert.equal(ownAttached(text), text, 'started by its pace alone: its text, and nothing after it')
  assert.equal(ownAttached(text, { stdout: '\n[{"url":"u"}]\n', lastRun: '2026-10-09T10:00:00Z' }), `${text}\n\n${FOUND_OPENING_OWN}\n[{"url":"u"}]`)
  assert.equal(FOUND_OPENING_OWN, 'The scheduler starts this because its check printed what is below. It says why this session started; what the work is, the text above says.')
  // A session is counted by its prompt, which is the name and nothing else: whatever the text says, and however it changes.
  const schedule = { automations: [{ name: 'work-queue', cap: 1, dir: '.claude/skills', dirs: ['.claude/skills'] }, own], unreadable: [] }
  assert.equal(automationOfPrompt('answer-comments', schedule), 'answer-comments')
  assert.equal(automationOfPrompt(' answer-comments\n', schedule), 'answer-comments')
  assert.equal(automationOfPrompt('/work-queue', schedule), 'work-queue')
  // The text itself, a prompt that only starts with the name, and the name typed as a command are no sessions of the automation.
  assert.equal(automationOfPrompt(text, schedule), undefined)
  assert.equal(automationOfPrompt('answer-comments is broken, fix it', schedule), undefined)
  assert.equal(automationOfPrompt('/answer-comments', schedule), undefined)
  // And a skill's automation typed with no slash is no session of the skill's.
  assert.equal(automationOfPrompt('work-queue', schedule), undefined)
})

test('the text of a skill file is what follows its front matter, wherever the reader of the schedule ends it: a closing line with blanks after its dashes, Windows line ends, a rule of dashes further down; NUL characters are dropped', () => {
  assert.equal(skillText('---\nname: x\n---\n\nDo it.\n'), 'Do it.')
  assert.equal(skillText('---\nname: x\n--- \n\nPart one.\n\n---\n\nPart two.\n'), 'Part one.\n\n---\n\nPart two.')
  assert.equal(skillText('---\r\nname: x\r\n---\r\n\r\nDo it.\r\nTwice.\r\n'), 'Do it.\r\nTwice.')
  assert.equal(skillText('No front matter.\n'), 'No front matter.')
  assert.equal(skillText('---\nname: x\n---\nDo\0 it.'), 'Do it.')
  assert.equal(skillText('---\nname: x\n---'), '')
})

test("the automations a person keeps on this computer are read after the skills, in name order, each one file whose text is what a session is handed; one that cannot be listed is named with why, and one named like a skill of the project takes that skill's automations off the list too", async () => {
  const repo = await mkdtemp(join(tmpdir(), 'scheduler-own-'))
  try {
    const own = join(repo, '.scheduler', 'automations')
    await mkdir(own, { recursive: true })
    for (const [name, front] of [['work-queue', 'schedule:\n  when: npx queue\n'], ['triage', 'schedule:\n  - word: quick\n    every: 6h\n  - word: consensual\n    every: 7d\n'], ['update-tickets', 'schedule:\n  every: 15m\n']] as const) {
      await mkdir(join(repo, '.claude', 'skills', name), { recursive: true })
      await writeFile(join(repo, '.claude', 'skills', name, 'SKILL.md'), skill(name, front))
    }
    await mkdir(join(repo, '.claude', 'skills', 'plan'), { recursive: true })
    await writeFile(join(repo, '.claude', 'skills', 'plan', 'SKILL.md'), '---\nname: plan\n---\nPlan.\n')
    const file = (name: string, front: string, text = 'Do the job.') => writeFile(join(own, `${name}.md`), `---\nname: ${name}\ndescription: "What it does."\ndisable-model-invocation: true\n${front}---\n\n${text}\n`)
    await file('watch-competitor', 'schedule:\n  every: 1h\n', '/look for threads.\n\n---\n- Tell me.')
    await file('answer-comments', 'schedule:\n  when: gh api comments\n  waits-for: when someone commented\n')
    // Named like a scheduled skill: neither it nor the skill's automations are listed, so the skill does not start on the automation's switch.
    await file('work-queue', 'schedule:\n  every: 1d\n')
    await file('triage', 'schedule:\n  every: 1d\n')
    // Named like a skill that schedules nothing: only the automation is left out.
    await file('plan', 'schedule:\n  every: 1d\n')
    await file('two-rows', 'schedule:\n  - every: 1d\n  - word: fast\n    every: 1h\n')
    await file('worded', 'schedule:\n  word: fast\n  every: 1h\n')
    await file('typo', 'schedule:\n  evry: 1h\n')
    await file('wordless', 'schedule:\n  every: 1h\n', ' ')
    await file('unscheduled', '')
    await file('endless', 'schedule:\n  every: 1h\n', 'x'.repeat(32_001))
    await file('longest', 'schedule:\n  every: 1h\n', 'x'.repeat(32_000))
    // Not an automation's file: another ending.
    await writeFile(join(own, 'notes.txt'), 'x')
    // Files that are there and cannot be listed are named too: a name no automation has, a folder, a link that leads nowhere.
    await writeFile(join(own, 'Loud Name.md'), '---\nschedule:\n  every: 1h\n---\nx\n')
    await mkdir(join(own, 'a-folder.md'))
    await symlink('nowhere.md', join(own, 'dangling.md'))
    const schedule = await readSchedule(repo, fakePlugins())
    // Two of them read as the tool writes one, their description a line behind, and are marked as the tool's to save again; the one whose check is written another way is not.
    assert.deepEqual(schedule.automations, [
      { name: 'update-tickets', every: { count: 15, unit: 'm', ms: 900_000, text: '15m' }, cap: 1, dir: '.claude/skills', dirs: ['.claude/skills'] },
      { name: 'answer-comments', when: 'gh api comments', waitsFor: 'when someone commented', cap: 1, dir: '.scheduler/automations', dirs: ['.scheduler/automations'], description: 'What it does.', text: 'Do the job.' },
      { name: 'longest', every: { count: 1, unit: 'h', ms: 3_600_000, text: '1h' }, cap: 1, dir: '.scheduler/automations', dirs: ['.scheduler/automations'], description: 'What it does.', text: 'x'.repeat(32_000), editable: true },
      { name: 'watch-competitor', every: { count: 1, unit: 'h', ms: 3_600_000, text: '1h' }, cap: 1, dir: '.scheduler/automations', dirs: ['.scheduler/automations'], description: 'What it does.', text: '/look for threads.\n\n---\n- Tell me.', editable: true },
    ])
    assert.deepEqual(schedule.unreadable, [
      { skill: 'Loud Name', reason: 'its file name may only have lower-case letters, digits and dashes', own: true },
      { skill: 'a-folder', reason: 'its file cannot be read', own: true },
      { skill: 'dangling', reason: 'its file cannot be read', own: true },
      { skill: 'endless', reason: 'its text is 32001 characters, and 32000 is the most', own: true },
      { skill: 'plan', reason: 'a skill of the project has this name too: rename or delete .scheduler/automations/plan.md, then switch on what you want', own: true },
      { skill: 'triage', reason: 'a skill of the project has this name too, so neither is listed: rename or delete .scheduler/automations/triage.md, then switch on what you want', own: true },
      { skill: 'two-rows', reason: 'its schedule must be one automation, with no word', own: true },
      { skill: 'typo', reason: 'unknown key evry', own: true },
      { skill: 'unscheduled', reason: 'it has no schedule', own: true },
      { skill: 'worded', reason: 'its schedule must be one automation, with no word', own: true },
      { skill: 'wordless', reason: 'it has no text after its front matter', own: true },
      { skill: 'work-queue', reason: 'a skill of the project has this name too, so neither is listed: rename or delete .scheduler/automations/work-queue.md, then switch on what you want', own: true },
    ])
    // The names two things have: this computer's picks under them are taken back.
    assert.deepEqual(schedule.clashes, ['plan', 'triage', 'work-queue'])
  } finally {
    await rm(repo, { recursive: true, force: true })
  }
})

test('an automation may have its check print one item per session: it needs the check, and names an agent provider and a model as any automation, for the sessions it starts', () => {
  assert.deepEqual(read('reply', skill('reply', 'schedule:\n  each: true\n  when: npx replies\n  agents: 3\n  agent: codex\n')), { automations: [{ name: 'reply', when: 'npx replies', cap: 3, dir: CLAUDE, dirs: [CLAUDE], agent: 'codex', each: true }], unreadable: [] })
  // A pace beside the check holds as on any automation, counted from the automation's last start or resume.
  assert.equal(read('reply', skill('reply', 'schedule:\n  each: true\n  when: npx replies\n  every: 10m\n')).automations[0]!.every?.text, '10m')
  const refused = (frontMatter: string): string | undefined => read('reply', skill('reply', frontMatter)).unreadable[0]?.reason
  assert.equal(refused('schedule:\n  each: true\n  every: 1h\n'), 'an automation with each needs when, the check that names the sessions')
  assert.equal(refused('schedule:\n  each: yes please\n  when: npx replies\n'), 'each is true, or left out')
  assert.equal(refused('schedule:\n  each: false\n  when: npx replies\n'), 'each is true, or left out')
})

test('an automation of a plugin may come and go with it (with-plugin)', () => {
  assert.equal(read('work', skill('work', 'schedule:\n  with-plugin: true\n  every: 1h\n')).automations[0]?.withPlugin, 'work')
  assert.equal(read('work', skill('work', 'schedule:\n  every: 1h\n')).automations[0]?.withPlugin, undefined)
  assert.equal(read('work', skill('work', 'schedule:\n  with-plugin: false\n  every: 1h\n')).unreadable[0]?.reason, 'with-plugin is true, or left out')
})

test('an automation may say a session takes the first of what its check lists, or all of it: it needs the check, and takes no each', () => {
  assert.deepEqual(read('work', skill('work', 'schedule:\n  takes: first\n  when: npx queue\n')), { automations: [{ name: 'work', when: 'npx queue', cap: 1, dir: CLAUDE, dirs: [CLAUDE], takes: 'first' }], unreadable: [] })
  assert.deepEqual(read('plan', skill('plan', 'schedule:\n  takes: all\n  when: npx tickets\n')).automations[0]?.takes, 'all')
  const refused = (frontMatter: string): string | undefined => read('work', skill('work', frontMatter)).unreadable[0]?.reason
  assert.equal(refused('schedule:\n  takes: first\n  every: 1h\n'), 'an automation with takes needs when, the check that lists the tasks')
  assert.equal(refused('schedule:\n  takes: true\n  when: npx queue\n'), 'takes is first or all, or left out')
  assert.equal(refused('schedule:\n  takes: all\n  each: true\n  when: npx queue\n'), 'an automation has each or takes, not both')
})

test('an automation may say in one line how its sessions finish, for sessions that publish nothing a person picks; publish is no key of an automation', () => {
  assert.equal(read('plan-tickets', skill('plan-tickets', 'schedule:\n  when: npx queue\n  finishes: Only updates tickets. It never opens a pull request.\n')).automations[0]?.finishes, 'Only updates tickets. It never opens a pull request.')
  assert.equal(read('a', skill('a', 'schedule:\n  when: npx queue\n')).automations[0]?.finishes, undefined, 'an automation that says nothing opens a pull request, or merges as its person picks')
  for (const line of ['""', '"two\\nlines"', 'true']) assert.equal(read('a', skill('a', `schedule:\n  when: npx queue\n  finishes: ${line}\n`)).unreadable[0]?.reason, 'finishes is one line of text', line)
  assert.equal(read('a', skill('a', 'schedule:\n  when: npx queue\n  publish: merge\n')).unreadable[0]?.reason, 'unknown key publish')
})

test('an automation may let its check run more often than the minute\'s tick, in seconds, and the listing says how often', () => {
  const [row] = read('reply', skill('reply', 'schedule:\n  each: true\n  when: npx replies\n  check-every: 15s\n')).automations
  assert.deepEqual(row?.checkEvery, { ms: 15_000, text: '15s' })
  assert.equal(read('a', skill('a', 'schedule:\n  when: npx queue\n')).automations[0]?.checkEvery, undefined, 'an automation that says nothing is checked once a minute')
})

test('an automation checked between ticks may name a command whose every print has it checked at once', () => {
  const [row] = read('reply', skill('reply', 'schedule:\n  each: true\n  when: npx replies\n  check-every: 15s\n  signal: npx replies signal\n')).automations
  assert.equal(row?.signal, 'npx replies signal')
  const refused = (frontMatter: string): string | undefined => read('a', skill('a', frontMatter)).unreadable[0]?.reason
  assert.equal(refused('schedule:\n  when: npx queue\n  signal: npx queue signal\n'), 'signal needs check-every')
  assert.equal(refused('schedule:\n  when: npx queue\n  check-every: 15s\n  signal: true\n'), 'signal is a shell command line')
})
