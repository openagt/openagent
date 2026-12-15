import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { loadedEvent } from './loaded.js'

test("what an agent loaded reads as a person says it: a file of its folder from there, any other from their home or whole, the one a link leads to; a skill with the program's description, else its SKILL.md's, else its name alone", () => {
  const base = mkdtempSync(join(tmpdir(), 'loaded-'))
  try {
    const cwd = join(base, 'shop')
    const skill = join(cwd, '.claude', 'skills', 'deploy', 'SKILL.md')
    mkdirSync(join(skill, '..'), { recursive: true })
    writeFileSync(skill, '---\nname: deploy\ndescription: Deploy the shop.\n---\n\n# Deploy\n')
    writeFileSync(join(base, 'rules.md'), 'Be brief.\n')
    symlinkSync(join(base, 'rules.md'), join(base, 'linked.md'))
    const { files, skills, system } = loadedEvent(
      {
        files: [join(cwd, 'AGENTS.md'), join(cwd, 'web', 'AGENTS.md'), join(homedir(), 'no-such-folder', 'CLAUDE.md'), join(base, 'linked.md')],
        servers: [{ name: 'docs' }],
        skills: [{ name: 'said', description: ' By the program. ', path: skill }, { name: 'deploy', path: skill }, { name: 'gone', path: join(base, 'SKILL.md') }, { name: 'built-in' }],
      },
      { cwd, system: 'Give every wait a time limit.', later: [] },
    )
    assert.deepEqual(files.slice(0, 3), [{ path: 'AGENTS.md' }, { path: join('web', 'AGENTS.md') }, { path: join('~', 'no-such-folder', 'CLAUDE.md') }])
    assert.match(files[3]!.path, /rules\.md$/)
    assert.deepEqual(skills, [{ name: 'said', description: 'By the program.' }, { name: 'deploy', description: 'Deploy the shop.' }, { name: 'gone' }, { name: 'built-in' }])
    assert.equal(system, 'Give every wait a time limit.')
    assert.deepEqual(loadedEvent({ files: [], servers: [{ name: 'web' }, { name: 'docs' }], skills: [] }, { cwd, later: ['**/CLAUDE.md'] }), { type: 'loaded', files: [], servers: [{ name: 'docs' }, { name: 'web' }], skills: [] }, 'the servers by name; no repository: no file of its to read later; no words of the caller in its system prompt: none said')
  } finally {
    rmSync(base, { recursive: true, force: true })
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
    const { files } = loadedEvent({ files: [join(cwd, 'CLAUDE.md')], servers: [], skills: [] }, { cwd, later: ['**/CLAUDE.md', '**/.claude/rules/**/*.md'] })
    assert.deepEqual(files, [
      { path: 'CLAUDE.md' },
      { path: '.claude/rules/sql.md', only: ['db/**', '*.sql'] },
      { path: '.claude/rules/types.md', only: ['src/**/*.ts'] },
      { path: 'web/CLAUDE.md', only: ['web/'] },
      { path: 'web/app/.claude/rules/look/css.md', only: ['web/app/'] },
    ])
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})
