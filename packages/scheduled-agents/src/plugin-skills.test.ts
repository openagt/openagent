import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { memoryStore } from '@openagt/local-data/testing'
import { createPlugins, defineModule } from '@openagt/plugins'
import { fakePlugins } from '@openagt/plugins/testing'
import type { SessionSkill, SkillsPlugin } from '@openagt/skills/plugin'
import { pluginSkills } from './plugin-skills.js'

const plugin = (name: string, sessionSkills: () => SessionSkill[]) => ({ module: defineModule<SkillsPlugin>({ name, skills: { sessionSkills } }) })

test("the plugins' skills are read as a session's process reads them: none without a plugin, and what could not be read is said", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'scheduler-skills-'))
  try {
    assert.deepEqual(await pluginSkills(dir, fakePlugins()), { skills: [], unreadable: [] }, 'started by hand, outside OpenAgent: no plugin')
    const plugins = createPlugins([
      plugin('nightly', () => [{ name: 'nightly', dir: pathToFileURL(join(dir, 'nightly/')) }]),
      plugin('broken', () => {
        throw new Error('no skills today')
      }),
    ], { store: memoryStore() })
    const read = await pluginSkills(dir, plugins)
    assert.deepEqual(read.skills.map(skill => ({ ...skill, dir: resolve(skill.dir) })), [{ name: 'nightly', dir: join(dir, 'nightly'), plugin: 'nightly', label: 'nightly' }])
    assert.deepEqual(read.unreadable, [{ skill: "the broken plugin's skills", reason: 'no skills today' }])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("a plugin's skill that names its command is read with the folder of that command: every automation's check runs it by name", async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'scheduler-command-')))
  try {
    const pkg = join(dir, 'replies')
    await mkdir(join(pkg, 'bin'), { recursive: true })
    await writeFile(join(pkg, 'package.json'), JSON.stringify({ name: '@acme/replies', bin: { replies: 'bin/replies' } }))
    await writeFile(join(pkg, 'bin', 'replies'), '#!/bin/sh\necho []\n')
    const read = await pluginSkills(dir, createPlugins([plugin('replies', () => [{ name: 'reply', dir: pkg, command: 'replies' }])], { store: memoryStore() }))
    assert.deepEqual(read.skills, [{ name: 'reply', dir: pkg, plugin: 'replies', label: 'replies', automations: [join(pkg, 'bin')] }])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
