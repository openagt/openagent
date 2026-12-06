import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { givenSkills } from './given.js'

test('the skills the agent has from the links: each one linked where a harness looks, by its name and description; one whose place the project kept for its own is not said', async () => {
  const root = await mkdtemp(join(tmpdir(), 'openagent-given-'))
  try {
    const shipped = join(root, 'shipped')
    const skill = async (name: string, text: string): Promise<string> => {
      await mkdir(join(shipped, name), { recursive: true })
      await writeFile(join(shipped, name, 'SKILL.md'), text)
      return join(shipped, name)
    }
    const links = [
      { name: 'branches', dir: await skill('branches', '---\nname: branches\ndescription: "Where your work goes."\n---\nBody.\n') },
      { name: 'logs', dir: await skill('logs', '# No front matter\n') },
      { name: 'deploy', dir: await skill('deploy', '---\ndescription: The module\'s deploy.\n---\n') },
      { name: 'unlinked', dir: await skill('unlinked', '---\ndescription: Never linked.\n---\n') },
    ]
    const work = join(root, 'work')
    await mkdir(join(work, '.claude/skills'), { recursive: true })
    await mkdir(join(work, '.agents/skills'), { recursive: true })
    await symlink(links[0]!.dir, join(work, '.claude/skills/branches'))
    // Codex's folder alone is a place a harness looks too.
    await symlink(links[1]!.dir, join(work, '.agents/skills/logs'))
    // The project's own deploy stood there first: the agent has that one.
    await mkdir(join(work, '.claude/skills/deploy'))
    await writeFile(join(work, '.claude/skills/deploy/SKILL.md'), '---\ndescription: The project\'s deploy.\n---\n')

    assert.deepEqual(await givenSkills(work, links), [{ name: 'branches', description: 'Where your work goes.' }, { name: 'logs' }])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
