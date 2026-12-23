import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { loadedEvents } from './loaded.js'
import { keepSkillFile, readSkillFile, skillFilesDir } from './skill-files.js'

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
    const { files, skills, system } = loadedEvents({ cwd, system: 'Give every wait a time limit.', later: [] })({
      files: [join(cwd, 'AGENTS.md'), join(cwd, 'web', 'AGENTS.md'), join(homedir(), 'no-such-folder', 'CLAUDE.md'), join(base, 'linked.md')],
      servers: [{ name: 'docs' }],
      skills: [{ name: 'said', description: ' By the program. ', path: skill }, { name: 'deploy', path: skill }, { name: 'gone', path: join(base, 'SKILL.md') }, { name: 'built-in' }],
    })
    assert.deepEqual(files.slice(0, 3), [{ path: 'AGENTS.md' }, { path: join('web', 'AGENTS.md') }, { path: join('~', 'no-such-folder', 'CLAUDE.md') }])
    assert.match(files[3]!.path, /rules\.md$/)
    assert.equal(files[3]!.text, 'Be brief.\n')
    const file = skills[1]!.file!
    assert.equal(await readSkillFile(file), text)
    assert.deepEqual(readdirSync(skillFilesDir()), [file])
    assert.deepEqual(skills, [{ name: 'built-in' }, { name: 'deploy', description: 'Deploy the shop.', file }, { name: 'gone' }, { name: 'said', description: 'By the program.', file }])
    assert.equal(system, 'Give every wait a time limit.')
    assert.deepEqual(loadedEvents({ cwd, later: ['**/CLAUDE.md'] })({ files: [], servers: [{ name: 'web' }, { name: 'docs' }], skills: [] }), { type: 'loaded', files: [], servers: [{ name: 'docs' }, { name: 'web' }], skills: [] }, 'the servers by name; no repository: no file of its to read later; no words of the caller in its system prompt: none said')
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
    const said = (event: ReturnType<typeof loadedEvents>) => event({ files: [agents, empty], servers: [], skills: [] }).files
    const skill = (event: ReturnType<typeof loadedEvents>) => event({ files: [], servers: [], skills: [{ name: 'brief', path: agents }] }).skills
    const first = loadedEvents({ cwd, later: [] })
    const was = [{ path: 'AGENTS.md', text: 'Be brief.\n' }, { path: 'CLAUDE.md' }]
    assert.deepEqual(said(first), was)
    writeFileSync(agents, 'Be thorough.\n')
    assert.deepEqual(said(first), was)
    assert.deepEqual(skill(first), [{ name: 'brief', file: keepSkillFile('Be brief.\n') }])
    assert.deepEqual(said(loadedEvents({ cwd, later: [] })), [{ path: 'AGENTS.md', text: 'Be thorough.\n' }, { path: 'CLAUDE.md' }])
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
    const { files } = loadedEvents({ cwd, later: ['**/CLAUDE.md', '**/.claude/rules/**/*.md'] })({ files: [join(cwd, 'CLAUDE.md')], servers: [], skills: [] })
    assert.deepEqual(files, [
      { path: 'CLAUDE.md', text: 'Be brief.\n' },
      { path: '.claude/rules/sql.md', only: ['db/**', '*.sql'], text: '---\npaths: ["db/**", "*.sql"]\n---\n\nNo joins.\n' },
      { path: '.claude/rules/types.md', only: ['src/**/*.ts'], text: '---\npaths: src/**/*.ts\n---\n\nNo any.\n' },
      { path: 'web/CLAUDE.md', only: ['web/'], text: 'Be brief.\n' },
      { path: 'web/app/.claude/rules/look/css.md', only: ['web/app/'], text: 'Be brief.\n' },
    ])
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})
