import { strict as assert } from 'node:assert'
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
        skills: [{ name: 'said', description: ' By the program. ', path: skill }, { name: 'deploy', path: skill }, { name: 'gone', path: join(base, 'SKILL.md') }, { name: 'built-in' }],
      },
      { cwd, system: 'Give every wait a time limit.' },
    )
    assert.deepEqual(files.slice(0, 3), ['AGENTS.md', join('web', 'AGENTS.md'), join('~', 'no-such-folder', 'CLAUDE.md')])
    assert.match(files[3]!, /rules\.md$/)
    assert.deepEqual(skills, [{ name: 'said', description: 'By the program.' }, { name: 'deploy', description: 'Deploy the shop.' }, { name: 'gone' }, { name: 'built-in' }])
    assert.equal(system, 'Give every wait a time limit.')
    assert.deepEqual(loadedEvent({ files: [], skills: [] }, { cwd }), { type: 'loaded', files: [], skills: [] }, 'no words of the caller in its system prompt: none said')
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})
