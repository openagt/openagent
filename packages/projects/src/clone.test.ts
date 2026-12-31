import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cloneProject, cloneTarget, typedAddress, type CloneRunner } from './clone.js'

/** An account's access as a module gives it (`GitPlugin`): its git settings in git's environment, and who commits. */
function accessOf(config: [string, string][]): { env: Record<string, string> } {
  return { env: { GIT_CONFIG_COUNT: String(config.length), ...Object.fromEntries(config.flatMap(([key, value], i) => [[`GIT_CONFIG_KEY_${i}`, key], [`GIT_CONFIG_VALUE_${i}`, value]])), GIT_AUTHOR_NAME: 'octo-agent' } }
}

const HOME = '/home/ada'

test('an address is read as a person types it, and goes to the projects folder under the repository\'s own name, its owner before it where that is taken', () => {
  const shop = { address: 'github.com/ada/shop', paths: ['/home/ada/projects/shop', '/home/ada/projects/ada-shop', '/home/ada/projects/github.com-ada-shop'] }
  assert.deepEqual(cloneTarget('github.com/ada/shop', HOME), { url: 'https://github.com/ada/shop', ...shop })
  assert.deepEqual(cloneTarget('  https://github.com/ada/shop/ ', HOME), { url: 'https://github.com/ada/shop', ...shop })
  assert.deepEqual(cloneTarget('https://github.com/ada/shop.git', HOME), { url: 'https://github.com/ada/shop.git', ...shop })
  assert.deepEqual(cloneTarget('git@github.com:ada/shop.git', HOME), { url: 'git@github.com:ada/shop.git', ...shop })
  assert.deepEqual(cloneTarget('ssh://git@github.com:22/ada/shop.git', HOME), { url: 'ssh://git@github.com:22/ada/shop.git', ...shop })
  // The kind of address is written as git spells it, whatever the person's capitals.
  assert.deepEqual(cloneTarget('SSH://git@github.com/ada/shop.git', HOME), { url: 'ssh://git@github.com/ada/shop.git', ...shop })
  assert.deepEqual(cloneTarget('HTTPS://github.com/ada/shop', HOME), { url: 'https://github.com/ada/shop', ...shop })
  // The folder keeps the name's letters as typed; the address is the one every machine knows the project by.
  assert.deepEqual(cloneTarget('gitlab.example.com/Team/Sub/My.App', HOME), { url: 'https://gitlab.example.com/Team/Sub/My.App', address: 'gitlab.example.com/team/sub/my.app', paths: ['My.App', 'Sub-My.App', 'Team-Sub-My.App', 'gitlab.example.com-Team-Sub-My.App'].map(folder => `/home/ada/projects/${folder}`) })
})

test('what is no repository\'s address is none: a folder, another kind of address, a login in it, an option, a way out of the projects folder', () => {
  for (const typed of [
    '',
    'shop',
    'ada/shop', // no host: whose?
    '/Users/ada/shop',
    './shop',
    'file:///Users/ada/shop',
    'http://github.com/ada/shop', // not locked
    'ext::sh -c touch${IFS}/tmp/x',
    'ext::sh/x',
    '--upload-pack=touch /tmp/x',
    '-oProxyCommand=x@github.com:ada/shop',
    'https://token@github.com/ada/shop', // a login in the address
    'https://ada:secret@github.com/ada/shop',
    'https://github.com:8443/ada/shop',
    'github.com/ada/..',
    'github.com/ada/.git',
    'github.com/../../etc',
    'github.com/ada/-rf',
    'github.com/ada/sh op',
    'github.com/ada/shop\nmore',
    'git@github.com:-oProxyCommand=x/shop',
    `github.com/ada/${'x'.repeat(600)}`,
  ]) {
    assert.equal(cloneTarget(typed, HOME), undefined, typed)
  }
  assert.deepEqual(typedAddress('ada/shop'), { ok: false, error: '"ada/shop" is not a repository\'s address. One looks like github.com/you/project.' })
  assert.deepEqual(typedAddress('github.com/ada/shop'), { ok: true, address: 'github.com/ada/shop' })
  // A page's address is its repository's (#2681): what follows the path never reaches git.
  for (const typed of ['github.com/ada/shop?x=1', 'github.com/ada/shop#main', 'https://github.com/ada/shop/issues/50']) {
    assert.deepEqual(cloneTarget(typed, HOME), cloneTarget('github.com/ada/shop', HOME), typed)
  }
})

/** A git that clones nothing from anywhere: it makes the folder a repository whose origin is the address it was given. */
function pretendGit(): { run: CloneRunner; calls: { args: readonly string[]; env: NodeJS.ProcessEnv }[] } {
  const calls: { args: readonly string[]; env: NodeJS.ProcessEnv }[] = []
  const run: CloneRunner = async (args, env) => {
    calls.push({ args, env })
    const [url, path] = args.slice(-2) as [string, string]
    execFileSync('git', ['init', '-q', path])
    execFileSync('git', ['-C', path, 'remote', 'add', 'origin', url])
    return { ok: true }
  }
  return { run, calls }
}

test("a repository is cloned into the projects folder, over the web, with the person's credential helpers dropped and no question to a person; one already there is taken as it is", async () => {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'openagent-clone-')))
  try {
    const git = pretendGit()
    const path = join(home, 'projects', 'shop')
    assert.deepEqual(await cloneProject('github.com/ada/shop', { home, run: git.run, env: { PATH: '/bin' } }), { ok: true, path, cloned: true })
    // Made beside the folder, under a name no repository has, and moved there once it is whole.
    const made = git.calls[0]!.args.at(-1)!
    assert.match(made, new RegExp(`^${join(home, 'projects')}/\\.shop\\.cloning-[A-Za-z0-9]{6}$`))
    assert.deepEqual(git.calls[0]!.args.slice(0, -1), ['-c', 'credential.helper=', '-c', 'protocol.allow=never', '-c', 'protocol.https.allow=always', 'clone', '--origin', 'origin', '--', 'https://github.com/ada/shop'])
    assert.deepEqual(git.calls[0]!.env, { PATH: '/bin', GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '' })
    assert.deepEqual(await readdir(join(home, 'projects')), ['shop'])

    // The same repository, typed another way: nothing is cloned again.
    assert.deepEqual(await cloneProject('git@github.com:Ada/shop.git', { home, run: git.run }), { ok: true, path, cloned: false })
    assert.equal(git.calls.length, 1)

    // A folder that is no repository is never written over: the clone goes beside it.
    await mkdir(join(home, 'projects', 'notes'))
    await writeFile(join(home, 'projects', 'notes', 'keep.txt'), 'mine')
    assert.deepEqual(await cloneProject('github.com/ada/notes', { home, run: git.run }), { ok: true, path: join(home, 'projects', 'ada-notes'), cloned: true })
    assert.deepEqual(await readdir(join(home, 'projects', 'notes')), ['keep.txt'])

    // As one of OpenAgent's accounts: its settings after the person's helpers are dropped.
    const access = accessOf([['credential.https://github.com.helper', '!gh-as-octo'], ['url.https://github.com/.insteadOf', 'git@github.com:']])
    await cloneProject('github.com/ada/tools', { home, run: git.run, env: {}, access })
    assert.deepEqual(git.calls[2]!.args.slice(0, 6), ['-c', 'credential.helper=', '-c', 'credential.https://github.com.helper=!gh-as-octo', '-c', 'url.https://github.com/.insteadOf=git@github.com:'])
    // The rest of the account's environment goes with it: who commits.
    assert.equal(git.calls[2]!.env['GIT_AUTHOR_NAME'], 'octo-agent')
    // An SSH address would use the person's own key: refused, unless the account takes it over the web.
    assert.deepEqual(await cloneProject('git@github.com:ada/keys.git', { home, run: git.run }), { ok: false, error: 'OpenAgent reads github.com/ada/keys over SSH only through one of its own accounts, never with your own key. Paste its https:// address, or add an account at github.com in Settings › Accounts.' })
    assert.equal(git.calls.length, 3)
    assert.deepEqual(await cloneProject('git@github.com:ada/keys.git', { home, run: git.run, access }), { ok: true, path: join(home, 'projects', 'keys'), cloned: true })
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('another repository of the same name goes in a folder named by its owner too, and is found there again (#3080)', async () => {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'openagent-clone-')))
  try {
    const git = pretendGit()
    const projects = join(home, 'projects')
    const add = (address: string) => cloneProject(address, { home, run: git.run })
    assert.deepEqual(await add('github.com/brillout/skills'), { ok: true, path: join(projects, 'skills'), cloned: true })
    assert.deepEqual(await add('github.com/openagt/skills'), { ok: true, path: join(projects, 'openagt-skills'), cloned: true })
    // The same owner and name at another host.
    assert.deepEqual(await add('codeberg.org/openagt/skills'), { ok: true, path: join(projects, 'codeberg.org-openagt-skills'), cloned: true })
    assert.deepEqual((await readdir(projects)).sort(), ['codeberg.org-openagt-skills', 'openagt-skills', 'skills'])

    // Each is taken where it is, not cloned again, also once the first folder is free.
    await rm(join(projects, 'skills'), { recursive: true })
    assert.deepEqual(await add('github.com/openagt/skills'), { ok: true, path: join(projects, 'openagt-skills'), cloned: false })
    assert.equal(git.calls.length, 3)

    // Every folder it could go in holds something else: refused, and nothing is cloned.
    for (const folder of ['shop', 'ada-shop', 'github.com-ada-shop']) await mkdir(join(projects, folder))
    assert.deepEqual(await add('github.com/ada/shop'), {
      ok: false,
      error: `github.com/ada/shop has no folder to go in: ${join(projects, 'shop')}, ${join(projects, 'ada-shop')}, ${join(projects, 'github.com-ada-shop')} are there already, and hold something else. Move one away first.`,
    })
    assert.equal(git.calls.length, 3)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('the same repository asked for twice at once is cloned once, and a folder still being cloned is no project yet', async () => {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'openagent-clone-')))
  try {
    const git = pretendGit()
    const seenWhileCloning: string[][] = []
    const slow: CloneRunner = async (args, env, timeoutMs) => {
      await new Promise(resolve => setTimeout(resolve, 80))
      // What a second ask would find while the first clone is on its way: no `shop` yet.
      seenWhileCloning.push((await readdir(join(home, 'projects'))).filter(name => !name.startsWith('.')))
      return git.run(args, env, timeoutMs)
    }
    const path = join(home, 'projects', 'shop')
    const [first, second, other] = await Promise.all([
      cloneProject('github.com/ada/shop', { home, run: slow }),
      cloneProject('https://github.com/ada/shop.git', { home, run: slow }),
      cloneProject('github.com/grace/shop', { home, run: slow }),
    ])
    assert.deepEqual(first, { ok: true, path, cloned: true })
    assert.deepEqual(second, { ok: true, path, cloned: false })
    assert.deepEqual(other, { ok: true, path: join(home, 'projects', 'grace-shop'), cloned: true }, 'another repository of the same name finds the folder taken')
    assert.equal(git.calls.length, 2)
    assert.deepEqual(seenWhileCloning, [[], ['shop']])
    assert.deepEqual((await readdir(join(home, 'projects'))).sort(), ['grace-shop', 'shop'])

    // A folder that came to be there while the clone ran is not written over.
    const racing: CloneRunner = async (args, env, timeoutMs) => {
      await mkdir(join(home, 'projects', 'late'))
      await writeFile(join(home, 'projects', 'late', 'keep.txt'), 'mine')
      return git.run(args, env, timeoutMs)
    }
    assert.deepEqual(await cloneProject('github.com/ada/late', { home, run: racing }), { ok: true, path: join(home, 'projects', 'ada-late'), cloned: true })
    assert.deepEqual((await readdir(join(home, 'projects'))).sort(), ['ada-late', 'grace-shop', 'late', 'shop'])
    assert.deepEqual(await readdir(join(home, 'projects', 'late')), ['keep.txt'])
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('a clone that fails leaves no folder, and says why in git\'s own last words; a repository this computer cannot read says what is missing', async () => {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'openagent-clone-')))
  try {
    const failing = (said: string, timedOut = false): CloneRunner => async args => {
      // What git leaves when it is stopped half-way.
      await mkdir(join(args.at(-1)!, '.git'), { recursive: true })
      return { ok: false, said, timedOut }
    }
    // Neither the folder nor the one the clone was being made in.
    const gone = async (name: string) => {
      assert.equal(await stat(join(home, 'projects', name)).then(() => true, () => false), false)
      assert.deepEqual(await readdir(join(home, 'projects')), [])
    }

    assert.deepEqual(await cloneProject('github.com/ada/private', { home, run: failing("Cloning into '/x'...\nfatal: could not read Username for 'https://github.com': terminal prompts disabled\n") }), {
      ok: false,
      error: "This computer has no account of OpenAgent's that can read github.com/ada/private, or there is no such repository: a private one needs one, added in Settings › Accounts. git said: could not read Username for 'https://github.com': terminal prompts disabled",
    })
    await gone('private')
    assert.deepEqual(await cloneProject('example.com/ada/shop', { home, run: failing("fatal: unable to access 'https://example.com/ada/shop/': Could not resolve host: example.com\n") }), {
      ok: false,
      error: "unable to access 'https://example.com/ada/shop/': Could not resolve host: example.com",
    })
    assert.deepEqual(await cloneProject('github.com/ada/huge', { home, run: failing('', true) }), { ok: false, error: 'Cloning github.com/ada/huge took too long, and was stopped.' })
    await gone('huge')
    assert.deepEqual(await cloneProject('github.com/ada/quiet', { home, run: failing('') }), { ok: false, error: 'git could not clone it.' })
    assert.deepEqual(await cloneProject('not an address', { home, run: failing('') }), { ok: false, error: '"not an address" is not a repository\'s address. One looks like github.com/you/project.' })
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('the real git refuses a way in an address does not name, even when asked for one', async () => {
  // What the two `protocol` settings are for: were an address ever read wrongly, git itself would still not run a program for it.
  const home = await realpath(await mkdtemp(join(tmpdir(), 'openagent-clone-')))
  try {
    const marker = join(home, 'ran')
    assert.throws(() => execFileSync('git', ['-c', 'protocol.allow=never', '-c', 'protocol.https.allow=always', 'clone', '--', `ext::sh -c "touch ${marker}"`, join(home, 'x')], { stdio: 'pipe' }))
    assert.equal(await stat(marker).then(() => true, () => false), false)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})
