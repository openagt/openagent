import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { nodeGitRunner } from './git.js'
import { copiesLine, runRepos } from './run-repos.js'
import { openSessionFolder } from './session-folder.js'

// The repos a session has beside its project, as the module says them (`run.repos`), on real
// repositories and in a sessions home of the test's own.

const git = nodeGitRunner()
const repos = runRepos(git)

test('repos are named, copied into the session with the line saying where, and the ones its agent added found', async () => {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'run-repos-')))
  const before = process.env.XDG_CONFIG_HOME
  process.env.XDG_CONFIG_HOME = base
  const folder = join(base, 'openagent-sessions', 's1')
  try {
    for (const name of ['app', 'lib', 'site']) {
      await git(['init', '-q', '-b', 'main', join(base, name)], base)
      await writeFile(join(base, name, 'README.md'), 'hi\n')
      await git(['add', '-A'], join(base, name))
      await git(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init'], join(base, name))
    }
    const [app, lib, site] = ['app', 'lib', 'site'].map(name => ({ name, from: join(base, name) }))
    assert.deepEqual(await repos.named([app!.from, lib!.from]), [app, lib])
    await assert.rejects(repos.named([base]), { message: `${base} is not a git repository` })

    const given = await repos.add({ id: 's1', repos: [] }, [app!.from])
    assert.deepEqual(given, { repos: [app], told: copiesLine(folder, 'agent-s1', [app!]) })
    assert.equal(repos.folderOf('s1', 'app'), join(folder, 'app'))
    assert.deepEqual(await repos.add({ id: 's1', repos: [app!] }, [app!.from]), { repos: [app] }, 'one it has already is not told again')
    assert.deepEqual(await repos.named([app!.from, lib!.from], { id: 's1', repos: [app!] }), [lib], 'the new ones alone')

    // Its agent adds one while it works (`branches add`): the session is told, and finds it.
    const changed = new Promise<void>(resolve => {
      const stop = repos.watch('s1', () => (stop(), resolve()))
    })
    await openSessionFolder(join(base, 'openagent-sessions'), 's1', [site!], git)
    await changed
    assert.deepEqual(await repos.found({ id: 's1', repos: [app!] }), [site])
    // A session with no folder of its own has none to watch.
    repos.watch('s2', () => assert.fail('nothing changes'))()
  } finally {
    if (before === undefined) delete process.env.XDG_CONFIG_HOME
    else process.env.XDG_CONFIG_HOME = before
    await rm(base, { recursive: true, force: true })
  }
})

test('the line about more than one copy names each', () => {
  assert.equal(
    copiesLine('/s', 'agent-x', [{ name: 'lib', from: '/repos/lib' }, { name: 'web', from: '/repos/web' }]),
    'Context: this session has its own copies of repos, on the branch agent-x: /s/lib (copied from /repos/lib), /s/web (copied from /repos/web). Read and change them there, not in the folders copied from.',
  )
})
