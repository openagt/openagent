import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { keptData, offerToDelete } from './kept-data.js'

/** A terminal that answers `answer` to what it is asked; nothing when it was closed. */
function terminal(answer?: string) {
  const out: string[] = []
  const err: string[] = []
  const asked: string[] = []
  return { out, err, asked, io: { out: (line: string) => out.push(line), err: (line: string) => err.push(line), ask: async (question: string) => (asked.push(question), answer) } }
}

async function inFolder(work: (dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'openagent-kept-'))
  try {
    await work(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test("what OpenAgent keeps of the person's: the shell's own and each module's, only what is on this computer, and never what only has a name like it", () =>
  inFolder(async dir => {
    const env = { HOME: dir }
    assert.deepEqual(keptData([], env), [])
    for (const folder of ['.openagent', '.openagent-computer', '.openagent.backup-2026-11-28', 'pictures']) await mkdir(join(dir, folder))
    await writeFile(join(dir, '.openagent.json'), '{}')
    const pictures = { path: join(dir, 'pictures'), holds: 'pictures in your messages' }
    const modules = [{ ui: { uninstall: { keeps: () => [pictures, { path: join(dir, 'gone'), holds: 'nothing' }] } } }, { ui: {} }, {}]
    assert.deepEqual(keptData(modules, env).map(({ path }) => path), [join(dir, '.openagent'), join(dir, '.openagent-computer'), join(dir, '.openagent.json'), pictures.path])
    assert.deepEqual(keptData(modules, env).at(-1), pictures)
  }))

test('it is named and asked about; only a yes deletes it: Enter, another word, a closed terminal and a run with nobody to ask keep it', () =>
  inFolder(async dir => {
    const logs = join(dir, 'logs')
    const list = join(dir, 'list.json')
    await mkdir(join(logs, 'deep'), { recursive: true })
    await writeFile(list, '{}')
    const kept = [{ path: logs, holds: 'session logs' }, { path: list, holds: 'your list of projects' }]
    for (const answer of ['', 'n', 'yesterday', undefined]) {
      const { io, out, asked } = terminal(answer)
      assert.equal(await offerToDelete(kept, io), 0)
      assert.match(out.join('\n'), /logs +session logs\n.*list\.json +your list of projects\n.*kept/)
      assert.match(asked.join(), /can't be undone\. \[y\/N\]/)
    }
    const { io: nobody, out } = terminal()
    assert.equal(await offerToDelete(kept, { out: nobody.out, err: nobody.err }), 0)
    assert.match(out.at(-1)!, /kept/)
    assert.deepEqual([existsSync(logs), existsSync(list)], [true, true])

    const yes = terminal(' Y ')
    assert.equal(await offerToDelete(kept, yes.io), 0)
    assert.match(yes.out.at(-1)!, /deleted/)
    assert.deepEqual([existsSync(logs), existsSync(list)], [false, false])
  }))

test('a link is deleted, never what it leads to; one that cannot be deleted is named, and the others still go', () =>
  inFolder(async dir => {
    const work = join(dir, 'work')
    await mkdir(work)
    await writeFile(join(work, 'mine.txt'), 'mine')
    await symlink(work, join(dir, 'link'))
    await writeFile(join(dir, 'last'), '')
    const { io, err } = terminal('yes')
    // No file's folder can be a file.
    assert.equal(await offerToDelete([{ path: join(dir, 'last', 'under'), holds: 'nothing' }, { path: join(dir, 'link'), holds: 'a link' }], io), 1)
    assert.match(err.join('\n'), /Could not delete .*under: ENOTDIR/)
    assert.deepEqual([existsSync(join(dir, 'link')), existsSync(join(work, 'mine.txt'))], [false, true])
  }))

test('nothing kept: nothing is said or asked; a path in the home folder is written with ~', async () => {
  const nothing = terminal('y')
  assert.equal(await offerToDelete([], nothing.io), 0)
  assert.deepEqual([nothing.out, nothing.asked], [[], []])
  const home = terminal('n')
  await offerToDelete([{ path: join(homedir(), '.openagent'), holds: 'session logs' }], home.io)
  assert.match(home.out.join('\n'), / ~[/\\]\.openagent  session logs/)
})
