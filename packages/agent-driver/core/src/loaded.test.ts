import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { loadedEvents, withKnownTexts, type LoadedEvent } from './loaded.js'
import { keepSkillFile, readSkillFile, skillFilesDir } from './skill-files.js'

/** The three groups of an event, by what they hold. */
const groups = ({ given }: LoadedEvent) => {
  assert.deepEqual(given.map(group => group.label), ['Files', 'MCP servers', 'Skills'], 'every group, an empty one too')
  return { files: given[0]!.items, servers: given[1]!, skills: given[2]!.items }
}
const ALWAYS = 'agent always reads it'
/** What is under a skill whose `SKILL.md` is kept as `kept`. */
const under = (kept: string) => [{ name: 'SKILL.md', note: 'agent reads it only when it uses the skill', kept }]

test("what an agent loaded reads as a person says it: a file of its folder from there, any other from their home or whole, the one a link leads to; the skills by name, each with the program's description, else its SKILL.md's, else its name alone, and with the name what its SKILL.md says is kept under, once for every session", async () => {
  const base = mkdtempSync(join(tmpdir(), 'loaded-'))
  try {
    const cwd = join(base, 'shop')
    const skill = join(cwd, '.claude', 'skills', 'deploy', 'SKILL.md')
    mkdirSync(join(skill, '..'), { recursive: true })
    const text = '---\nname: deploy\ndescription: Deploy the shop.\n---\n\n# Deploy\n'
    writeFileSync(skill, text)
    writeFileSync(join(base, 'rules.md'), 'Be brief.\n')
    symlinkSync(join(base, 'rules.md'), join(base, 'linked.md'))
    const event = loadedEvents({ cwd, system: 'Give every wait a time limit.', later: [] })({
      files: [join(cwd, 'AGENTS.md'), join(cwd, 'web', 'AGENTS.md'), join(homedir(), 'no-such-folder', 'CLAUDE.md'), join(base, 'linked.md')],
      servers: [{ name: 'docs' }],
      skills: [{ name: 'said', description: ' By the program. ', path: skill }, { name: 'deploy', path: skill }, { name: 'gone', path: join(base, 'SKILL.md') }, { name: 'built-in' }],
    })
    const { files, skills } = groups(event)
    assert.deepEqual(files.slice(0, 3), ['AGENTS.md', join('web', 'AGENTS.md'), join('~', 'no-such-folder', 'CLAUDE.md')].map(name => ({ name, note: ALWAYS })))
    assert.match(files[3]!.name, /rules\.md$/)
    assert.equal(files[3]!.text, 'Be brief.\n')
    const file = skills[1]!.items![0]!.kept!
    assert.equal(await readSkillFile(file), text)
    assert.deepEqual(readdirSync(skillFilesDir()), [file])
    assert.deepEqual(skills, [{ name: 'built-in' }, { name: 'deploy', text: 'Deploy the shop.', items: under(file) }, { name: 'gone' }, { name: 'said', text: 'By the program.', items: under(file) }])
    assert.equal(event.system, 'Give every wait a time limit.')
    assert.deepEqual(loadedEvents({ cwd, later: ['**/CLAUDE.md'] })({ files: [], servers: [{ name: 'web' }, { name: 'docs' }], skills: [] }), { type: 'loaded', given: [{ label: 'Files', items: [] }, { label: 'MCP servers', items: [{ name: 'docs' }, { name: 'web' }] }, { label: 'Skills', note: 'agent always reads the following skill descriptions', items: [] }] }, 'the servers by name; no repository: no file of its to read later; no words of the caller in its system prompt: none said')
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test("each file says its text, and a skill its SKILL.md's, as it was when the process first said what it loaded: what the agent writes there since is for the next process; an empty file says none", () => {
  const cwd = mkdtempSync(join(tmpdir(), 'loaded-text-'))
  try {
    const [agents, empty] = [join(cwd, 'AGENTS.md'), join(cwd, 'CLAUDE.md')]
    writeFileSync(agents, 'Be brief.\n')
    writeFileSync(empty, '\n')
    const said = (event: ReturnType<typeof loadedEvents>) => groups(event({ files: [agents, empty], servers: [], skills: [] })).files
    const skill = (event: ReturnType<typeof loadedEvents>) => groups(event({ files: [], servers: [], skills: [{ name: 'brief', path: agents }] })).skills
    const first = loadedEvents({ cwd, later: [] })
    const was = [{ name: 'AGENTS.md', note: ALWAYS, text: 'Be brief.\n' }, { name: 'CLAUDE.md', note: ALWAYS }]
    assert.deepEqual(said(first), was)
    writeFileSync(agents, 'Be thorough.\n')
    assert.deepEqual(said(first), was)
    assert.deepEqual(skill(first), [{ name: 'brief', items: under(keepSkillFile('Be brief.\n')) }])
    assert.deepEqual(said(loadedEvents({ cwd, later: [] })), [{ name: 'AGENTS.md', note: ALWAYS, text: 'Be thorough.\n' }, { name: 'CLAUDE.md', note: ALWAYS }])
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})

test('the instruction files an agent reads only once it works where they apply are the ones the project keeps in git, less the ones read already, each with where that is; one for the whole project that was not read is left out', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'loaded-later-'))
  try {
    const git = (...args: string[]) => execFileSync('git', args, { cwd, stdio: 'ignore' })
    git('init', '-q')
    const write = (file: string, text = 'Be brief.\n') => {
      mkdirSync(join(cwd, file, '..'), { recursive: true })
      writeFileSync(join(cwd, file), text)
    }
    for (const file of ['CLAUDE.md', '.claude/CLAUDE.md', 'web/CLAUDE.md', 'web/app/.claude/rules/look/css.md', 'web/README.md', 'out/CLAUDE.md']) write(file)
    write('.claude/rules/sql.md', '---\npaths: ["db/**", "*.sql"]\n---\n\nNo joins.\n')
    write('.claude/rules/types.md', '---\npaths: src/**/*.ts\n---\n\nNo any.\n')
    git('add', 'CLAUDE.md', '.claude', 'web')
    const { files } = groups(loadedEvents({ cwd, later: ['**/CLAUDE.md', '**/.claude/rules/**/*.md'] })({ files: [join(cwd, 'CLAUDE.md')], servers: [], skills: [] }))
    assert.deepEqual(files, [
      { name: 'CLAUDE.md', note: ALWAYS, text: 'Be brief.\n' },
      { name: '.claude/rules/sql.md', note: 'agent reads it only if working on `db/**` or `*.sql`', text: '---\npaths: ["db/**", "*.sql"]\n---\n\nNo joins.\n' },
      { name: '.claude/rules/types.md', note: 'agent reads it only if working on `src/**/*.ts`', text: '---\npaths: src/**/*.ts\n---\n\nNo any.\n' },
      { name: 'web/CLAUDE.md', note: 'agent reads it only if working inside `web/`', text: 'Be brief.\n' },
      { name: 'web/app/.claude/rules/look/css.md', note: 'agent reads it only if working inside `web/app/`', text: 'Be brief.\n' },
    ])
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})

test('a server says why it gives the agent no tools, and the servers that the agent reads the instructions of them, when one has some: known from before, both come back, but not for a server that needs a login since', () => {
  const event = (servers: Parameters<ReturnType<typeof loadedEvents>>[0]['servers']) => loadedEvents({ cwd: tmpdir(), later: [] })({ files: [], servers, skills: [] })
  const reads = 'agent always reads the following MCP descriptions'
  const full = event([{ name: 'docs', instructions: 'Search first.' }, { name: 'db', without: 'connection' }])
  assert.deepEqual(groups(full).servers, { label: 'MCP servers', note: reads, items: [{ name: 'db', note: 'it failed to connect' }, { name: 'docs', text: 'Search first.' }] })
  const late = event([{ name: 'docs' }, { name: 'db', without: 'connection' }])
  assert.equal(groups(late).servers.note, undefined)
  assert.equal(JSON.stringify(withKnownTexts(late, full)), JSON.stringify(full), 'to the letter: the log compares the lines')
  const out = event([{ name: 'docs', without: 'login' }, { name: 'db', without: 'connection' }])
  assert.deepEqual(withKnownTexts(out, full), out)
})
