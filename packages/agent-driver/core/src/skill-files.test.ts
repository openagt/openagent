import { strict as assert } from 'node:assert'
import { mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { keepSkillFile, readSkillFile, skillFilesDir } from './skill-files.js'

test("a skill's SKILL.md is kept once under its hash, in a folder of the user's beside the images', readable by them alone; only a name the store gives reads one", async () => {
  const home = await mkdtemp(join(tmpdir(), 'agent-driver-skill-files-'))
  try {
    const env = { HOME: home }
    assert.equal(skillFilesDir(env), join(home, '.openagent-skill-files'))
    const [name, same] = await Promise.all([keepSkillFile('# Deploy\n', env), keepSkillFile('# Deploy\n', env)])
    assert.equal(same, name)
    assert.match(name, /^[0-9a-f]{64}\.md$/)
    assert.equal(await keepSkillFile('# Deploy\n', env), name)
    assert.notEqual(await keepSkillFile('# Ship\n', env), name)
    assert.equal((await readdir(skillFilesDir(env))).length, 2)
    assert.equal((await stat(skillFilesDir(env))).mode & 0o777, 0o700)
    assert.equal((await stat(join(skillFilesDir(env), name))).mode & 0o777, 0o600)
    assert.equal(await readSkillFile(name, env), '# Deploy\n')
    await writeFile(join(home, 'secret.md'), 'secret')
    for (const none of [`${'e'.repeat(64)}.md`, '../secret.md', join(home, 'secret.md'), '']) assert.equal(await readSkillFile(none, env), undefined, none)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})
