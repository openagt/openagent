import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { DISTRIBUTION_ENV } from '@openagt/hooks'
import { pluginSkills } from './plugin-skills.js'

/** What a distribution's file starts with here: the skills a module gives, as `runSkills` makes them, for a file that is in no package. */
const RUN_SKILLS = `const skills = value => ({ hook: 'run skills', inRuns: true, value })\n`

test("the plugins' skills are read off the distribution handed down, as a run's process reads them: none without one, and what could not be read is said", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'scheduler-distribution-'))
  try {
    assert.deepEqual(await pluginSkills(dir, undefined, {}), { skills: [], unreadable: [] }, 'started by hand, outside OpenAgent: no distribution')
    const file = join(dir, 'distribution.mjs')
    await writeFile(
      file,
      `${RUN_SKILLS}export default [
  { module: { name: 'nightly', hooks: {}, adds: [skills(() => [{ name: 'nightly', dir: new URL('./nightly/', import.meta.url) }])] } },
  { module: { name: 'broken', hooks: {}, adds: [skills(() => { throw new Error('no skills today') })] } },
]\n`,
    )
    const read = await pluginSkills(dir, undefined, { [DISTRIBUTION_ENV]: file })
    // Under the folder's real path: node imports the distribution from there, so its `import.meta.url` is
    // the temp folder with its links followed (macOS's /var is /private/var).
    assert.deepEqual(read.skills.map(skill => ({ ...skill, dir: resolve(skill.dir) })), [{ name: 'nightly', dir: join(await realpath(dir), 'nightly'), plugin: 'nightly' }])
    assert.deepEqual(read.unreadable, [{ skill: "the broken plugin's skills", reason: 'no skills today' }])
    // Another file: a module once imported is the one every import of its file gets.
    const wrong = join(dir, 'wrong.mjs')
    await writeFile(wrong, 'export default 42\n')
    const broken = await pluginSkills(dir, undefined, { [DISTRIBUTION_ENV]: wrong })
    assert.deepEqual(broken.skills, [])
    assert.equal(broken.unreadable[0]?.skill, "the plugins' skills")
    assert.match(broken.unreadable[0]!.reason, /default-exports no distribution/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("a plugin's skill that names its command is read with the folder of that command: every row's check runs it by name", async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'scheduler-command-')))
  try {
    const pkg = join(dir, 'replies')
    await mkdir(join(pkg, 'bin'), { recursive: true })
    await writeFile(join(pkg, 'package.json'), JSON.stringify({ name: '@acme/replies', bin: { replies: 'bin/replies' } }))
    await writeFile(join(pkg, 'bin', 'replies'), '#!/bin/sh\necho []\n')
    const file = join(dir, 'distribution.mjs')
    await writeFile(file, `${RUN_SKILLS}export default [{ module: { name: 'replies', hooks: {}, adds: [skills(() => [{ name: 'reply', dir: ${JSON.stringify(pkg)}, command: 'replies' }])] } }]\n`)
    const read = await pluginSkills(dir, undefined, { [DISTRIBUTION_ENV]: file })
    assert.deepEqual(read.skills, [{ name: 'reply', dir: pkg, plugin: 'replies', commands: [join(pkg, 'bin')] }])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
