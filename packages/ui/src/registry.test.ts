import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { join } from 'node:path'
import {
  readPreferences,
  readRegistry,
  registryPreferencesStore,
  registryPath,
  writePreferences,
  patchPreferences,
  pinSession,
  PINNED_MOST,
  REGISTRY_FILE,
  REGISTRY_FILE_MODE,
  type Preferences,
  type RegistryFs,
} from './registry.js'

/**
 * An in-memory {@link RegistryFs} so the registry logic is tested without touching disk.
 *
 * `write` truncates before it stores, as a real `writeFile` does. That is what makes the
 * atomicity of #991 observable: `failWritesTo` models a crash or a full disk between the
 * truncate and the flush, leaving the file it truncated empty.
 */
function memFs(
  seed: Record<string, string> = {},
  options: { failWritesTo?: string; slow?: boolean; links?: Record<string, string> } = {},
): RegistryFs & { files: Map<string, string>; dirs: string[]; written: string[]; modes: Map<string, number> } {
  const files = new Map<string, string>(Object.entries(seed))
  const dirs: string[] = []
  const written: string[] = []
  // Permission bits, so the owner-only write (#1095) is observable without a real filesystem.
  const modes = new Map<string, number>()
  // An await point inside read and write, so concurrent callers interleave rather than each
  // running start to finish.
  const pause = async () => {
    if (options.slow) await new Promise(resolve => setTimeout(resolve, 1))
  }
  return {
    files,
    dirs,
    written,
    modes,
    async read(path) {
      await pause()
      const v = files.get(path)
      if (v === undefined) throw new Error(`ENOENT: ${path}`)
      return v
    },
    async write(path, contents) {
      written.push(path)
      files.set(path, '') // truncate, as `writeFile` does
      await pause()
      if (options.failWritesTo === path) throw new Error(`ENOSPC: ${path}`)
      files.set(path, contents)
    },
    async mkdir(path) {
      dirs.push(path) // no-op: the memory fs has no directories
    },
    async rename(from, to) {
      const contents = files.get(from)
      if (contents === undefined) throw new Error(`ENOENT: ${from}`)
      files.delete(from)
      files.set(to, contents)
      const mode = modes.get(from)
      modes.delete(from)
      if (mode !== undefined) modes.set(to, mode)
    },
    async chmod(path, mode) {
      if (!files.has(path)) throw new Error(`ENOENT: ${path}`)
      modes.set(path, mode)
    },
    async realpath(path) {
      return options.links?.[path] ?? path
    },
  }
}

const ENV = { HOME: '/home/u' }
const FILE = registryPath(ENV)

test('registryPath prefers XDG_CONFIG_HOME over HOME', () => {
  assert.equal(registryPath({ XDG_CONFIG_HOME: '/cfg' }), join('/cfg', REGISTRY_FILE))
  assert.equal(registryPath({ XDG_CONFIG_HOME: '/cfg', HOME: '/home/u' }), join('/cfg', REGISTRY_FILE))
})

test('registryPath falls back to a single dotfile under HOME (empty XDG counts as unset)', () => {
  assert.equal(registryPath(ENV), join('/home/u', '.' + REGISTRY_FILE))
  // The name itself, said once: a person finds this file by hand.
  assert.equal(registryPath(ENV), '/home/u/.openagent.json')
  assert.equal(registryPath({ XDG_CONFIG_HOME: '', HOME: '/home/u' }), join('/home/u', '.' + REGISTRY_FILE))
})

test('a read of the registry never fails, whatever the disk does or the file holds: its callers do not guard it', async () => {
  const unreadable: RegistryFs = {
    ...memFs(),
    read: async () => {
      throw new Error('EACCES: permission denied')
    },
  }
  assert.deepEqual(await readRegistry(ENV, unreadable), { preferences: {} })
  assert.deepEqual(await readPreferences(ENV, unreadable), {})
  // Every field of the wrong shape, as a hand edit could leave it.
  const junk = { preferences: { model: 3, overviewLayouts: 'x' } }
  assert.deepEqual(await readRegistry(ENV, memFs({ [FILE]: JSON.stringify(junk) })), { preferences: {} })
})

test('readRegistry reads only the object form; a shape it no longer writes is an empty registry', async () => {
  // A bare list, as the file once was, is read as nothing, like any other file this cannot make
  // sense of: with no users to carry, a second accepted shape is a permanent branch in the one
  // reader every surface goes through.
  const raw = JSON.stringify([{ recentsAgent: false }])
  assert.deepEqual(await readRegistry(ENV, memFs({ [FILE]: raw })), { preferences: {} })
})

test('readRegistry reads the object form with preferences and drops unknown/non-boolean fields', async () => {
  const raw = JSON.stringify({
    preferences: { onboardingDismissed: true, recentsAgent: 'yes', bogus: 1, showThinking: true },
  })
  assert.deepEqual(await readRegistry(ENV, memFs({ [FILE]: raw })), {
    preferences: { onboardingDismissed: true, showThinking: true }, // recentsAgent (non-boolean) + bogus dropped
  })
})

test('every boolean preference survives a save; the sanitizer cannot silently drop one (#944)', async () => {
  // `allOn` is typed over the boolean keys computed from `Preferences` itself, so adding a
  // boolean preference without listing it here is a compile error in this test — and a key the
  // sanitizer's list misses fails the round-trip below, the write-then-vanish shape #944 closes.
  type BooleanKey = {
    [K in keyof Preferences]-?: NonNullable<Preferences[K]> extends boolean ? K : never
  }[keyof Preferences]
  const allOn: Record<BooleanKey, boolean> = {
    onboardingDismissed: true,
    showThinking: true,
    turnsOpen: true,
    recentsPerson: true,
    recentsAgent: true,
  }
  const fs = memFs()
  await writePreferences(allOn, ENV, fs)
  assert.deepEqual(await readPreferences(ENV, fs), allOn)
})

test('the Overview\'s layouts survive a save, kept only as well-formed', async () => {
  const stored = (preferences: Record<string, unknown>) => readPreferences(ENV, memFs({ [FILE]: JSON.stringify({ preferences }) }))
  assert.deepEqual(await stored({ overviewLayouts: { '*': [{ id: 'usage', hidden: true }], p1: [{ id: 'summary', width: '1/2' }] } }), {
    overviewLayouts: { '*': [{ id: 'usage', hidden: true }], p1: [{ id: 'summary', width: '1/2' }] },
  })
  assert.deepEqual(await stored({ overviewLayouts: 'all' }), {}, 'junk is dropped')
  assert.deepEqual(await stored({ overviewLayouts: {} }), {}, 'no layout left: the key is left out')
})

test('sanitizePreferences reads only the current spellings', async () => {
  // A renamed key is an unknown key, and an unknown key is dropped — the same answer the sanitizer
  // gives junk. The agent provider, its model and whether sessions are named are kept as settings of their own now, and the options only OpenAgent's own runner
  // read are gone: a stored file written before is rewritten by hand, not by code that would then
  // have to stay forever.
  const stored = (preferences: Record<string, unknown>) =>
    readPreferences(ENV, memFs({ [FILE]: JSON.stringify({ preferences }) }))
  assert.deepEqual(await stored({ handoff: 'local', vanilla: true, transparent: true, browser: true, target: 'actions', autoPm: true }), {})
  assert.deepEqual(await stored({ driver: 'claude-code', model: 'opus', nameSessions: false }), {}, "the agent provider's picks are settings of their own")
  // The profile a session is on is the profiles module's setting now, no preference of the dashboard's.
  assert.deepEqual(await stored({ profile: 'reviewer', agent: 'reviewer' }), {})
  // How far a session takes its work is the profile's too.
  assert.deepEqual(await stored({ publish: 'merge' }), {})
})

test('the sidebar\'s order keeps only the orders it offers; the default, by creation, is stored as nothing', async () => {
  const stored = (preferences: Record<string, unknown>) =>
    readPreferences(ENV, memFs({ [FILE]: JSON.stringify({ preferences }) }))
  assert.deepEqual(await stored({ recentsSort: 'updated' }), { recentsSort: 'updated' })
  assert.deepEqual(await stored({ recentsSort: 'name' }), { recentsSort: 'name' })
  assert.deepEqual(await stored({ recentsSort: 'created' }), { recentsSort: 'created' })
  assert.deepEqual(await stored({ recentsSort: 'prompted' }), {})
  assert.deepEqual(await stored({ recentsSort: 'random' }), {})
  // What the list's rows show, each a yes or no, and what it is grouped by, one list being stored as nothing.
  assert.deepEqual(await stored({ recentsPerson: true, recentsAgent: true, recentsGroup: 'day' }), { recentsPerson: true, recentsAgent: true, recentsGroup: 'day' })
  assert.deepEqual(await stored({ recentsPerson: false, recentsAgent: 'yes', recentsGroup: 'none' }), { recentsPerson: false })
  assert.deepEqual(await stored({ recentsGroup: 'state' }), { recentsGroup: 'state' })
  assert.deepEqual(await stored({ recentsGroup: 'project' }), { recentsGroup: 'project' })
})

test('the pinned sessions are kept in the order they were pinned, each once and by a session\'s id, and none is stored as nothing', async () => {
  const fs = memFs()
  assert.deepEqual(await patchPreferences({ pinnedSessions: ['b', 'a', 'b', '../etc', 3] as string[] }, ENV, fs), { pinnedSessions: ['b', 'a'] })
  assert.deepEqual(await readPreferences(ENV, fs), { pinnedSessions: ['b', 'a'] })
  assert.deepEqual(await patchPreferences({ pinnedSessions: [] }, ENV, fs), {})
})

test('a pin is put among the ones stored, whatever the page that sent it had; two at once both stay, the oldest going past the most kept', async () => {
  const fs = memFs()
  await Promise.all([pinSession('a', true, ENV, fs), pinSession('b', true, ENV, fs)])
  assert.deepEqual(await readPreferences(ENV, fs), { pinnedSessions: ['a', 'b'] })
  assert.deepEqual(await pinSession('a', true, ENV, fs), { pinnedSessions: ['a', 'b'] }, 'pinned already, it keeps its place')
  assert.deepEqual(await pinSession('a', false, ENV, fs), { pinnedSessions: ['b'] })
  for (let at = 0; at < PINNED_MOST; at++) await pinSession(`r${at}`, true, ENV, fs)
  const kept = (await readPreferences(ENV, fs)).pinnedSessions!
  assert.deepEqual([kept.length, kept[0], kept.at(-1)], [PINNED_MOST, 'r0', `r${PINNED_MOST - 1}`])
})

test('patchPreferences merges only the keys it is given (#1148)', async () => {
  // The dashboard used to send its whole cached object, so a tab that had been open since before
  // someone else's change wrote the old value back over it. A patch touches only what it names.
  const fs = memFs({ [FILE]: JSON.stringify({ preferences: { theme: 'dark', editor: 'code' } }) })

  const stored = await patchPreferences({ showThinking: true }, ENV, fs)

  assert.deepEqual(stored, { theme: 'dark', editor: 'code', showThinking: true })
  assert.deepEqual(await readPreferences(ENV, fs), stored)
})

test('a patched key still clears the way it always has (#1148)', async () => {
  // No sentinel for "remove": the sanitizer already drops blanks, which is how the dashboard
  // clears the editor.
  const seed = { preferences: { editor: 'code', theme: 'dark' } }
  const fs = memFs({ [FILE]: JSON.stringify(seed) })

  assert.deepEqual(await patchPreferences({ editor: '' }, ENV, fs), { theme: 'dark' })
})

test('patchPreferences sanitizes the merged result, not just the patch (#1148)', async () => {
  // The one rule, applied once to the merge: an unknown key never lands, and a value outside the
  // known set drops the key rather than being stored — the same answer `writePreferences` gives.
  const fs = memFs({ [FILE]: JSON.stringify({ preferences: { theme: 'dark', editor: 'code' } }) })
  assert.deepEqual(await patchPreferences({ theme: 'moon', bogus: 3 } as never, ENV, fs), { editor: 'code' })
})

test('the preferences store exposes the patch the dashboard writes through (#1148)', async () => {
  const fs = memFs({ [FILE]: JSON.stringify({ preferences: { theme: 'dark' } }) })
  const store = registryPreferencesStore(ENV, fs)

  assert.deepEqual(await store.patch!({ editor: 'code' }), { theme: 'dark', editor: 'code' })
})

test('readPreferences on a missing file, or one with no preferences block, is {}', async () => {
  assert.deepEqual(await readPreferences(ENV, memFs()), {})
  assert.deepEqual(await readPreferences(ENV, memFs({ [FILE]: JSON.stringify({ other: [1] }) })), {})
})

test('writePreferences persists sanitized prefs', async () => {
  const fs = memFs({ [FILE]: JSON.stringify({ preferences: {} }) })
  await writePreferences({ recentsAgent: false, showThinking: true, bogus: 3 } as never, ENV, fs)
  assert.deepEqual(JSON.parse(fs.files.get(FILE)!), { preferences: { recentsAgent: false, showThinking: true } })
})

test('writePreferences trims a preferred editor and drops a blank one (#727)', async () => {
  const fs = memFs({ [FILE]: JSON.stringify({ preferences: {} }) })
  await writePreferences({ editor: '  cursor  ' }, ENV, fs)
  assert.deepEqual(await readPreferences(ENV, fs), { editor: 'cursor' }) // trimmed
  await writePreferences({ editor: '   ' }, ENV, fs) // blank = no choice
  assert.deepEqual(await readPreferences(ENV, fs), {}) // dropped
})

test('writePreferences keeps a known theme and drops an unknown one (#725)', async () => {
  const fs = memFs({ [FILE]: JSON.stringify({ preferences: {} }) })
  await writePreferences({ theme: 'dark' }, ENV, fs)
  assert.deepEqual(await readPreferences(ENV, fs), { theme: 'dark' })
  await writePreferences({ theme: 'solarized' } as never, ENV, fs) // not in the known set
  assert.deepEqual(await readPreferences(ENV, fs), {}) // dropped, falls back to system
})

test('writePreferences keeps a known look, stores the default look as nothing, and drops an unknown one', async () => {
  const fs = memFs({ [FILE]: JSON.stringify({ preferences: {} }) })
  await writePreferences({ accent: 'blue', font: 'inter', codeFont: 'geist-mono', documentFont: 'app' }, ENV, fs)
  assert.deepEqual(await readPreferences(ENV, fs), { accent: 'blue', font: 'inter', codeFont: 'geist-mono', documentFont: 'app' })
  await writePreferences({ font: 'ibm-plex-sans', codeFont: 'jetbrains-mono', documentFont: 'source-serif-4' }, ENV, fs)
  assert.deepEqual(await readPreferences(ENV, fs), {})
  await writePreferences({ palette: 'neutral', accent: 'beige', font: 'comic', codeFont: 'toString', documentFont: 'constructor' } as never, ENV, fs)
  assert.deepEqual(await readPreferences(ENV, fs), {})
})

test('registryPreferencesStore round-trips through the same file', async () => {
  const fs = memFs()
  const store = registryPreferencesStore(ENV, fs)
  assert.deepEqual(await store.read(), {})
  await store.save({ showThinking: true })
  assert.deepEqual(await store.read(), { showThinking: true })
})

test('the registry file is never written in place, only renamed over (#991)', async () => {
  const fs = memFs({ [FILE]: JSON.stringify({ preferences: {} }) })
  await writePreferences({ showThinking: true }, ENV, fs)
  assert.deepEqual(
    fs.written.filter(path => path === FILE),
    [],
    'the live file must only ever be replaced by a rename, so a reader sees the whole old or the whole new one',
  )
  assert.ok(fs.written.every(path => path.startsWith(`${FILE}.`) && path.endsWith('.tmp')))
  assert.deepEqual(await readRegistry(ENV, fs), { preferences: { showThinking: true } })
  assert.equal([...fs.files.keys()].length, 1, 'the temp file is renamed away, not left beside the real one')
})

test('a registry file kept elsewhere, and linked to from its place, is written there: the link stays', async () => {
  const kept = '/home/u/dotfiles/openagent.json'
  const fs = memFs({}, { links: { [FILE]: kept } })
  await writePreferences({ showThinking: true }, ENV, fs)
  assert.deepEqual([...fs.files.keys()], [kept])
})

test('a write that dies partway leaves the previous registry intact (#991)', async () => {
  const stored = JSON.stringify({ preferences: { recentsAgent: false } })
  // The disk fills between the truncate and the flush. Whatever it truncated must not be the live file.
  const fs = memFs({ [FILE]: stored }, { failWritesTo: `${FILE}.${process.pid}.tmp` })
  await assert.rejects(() => writePreferences({ showThinking: true }, ENV, fs), /ENOSPC/)
  assert.equal(fs.files.get(FILE), stored, 'the live file is untouched by a failed write')
  assert.deepEqual(await readRegistry(ENV, fs), { preferences: { recentsAgent: false } })
})

test('two concurrent patches do not drop each other (#991)', async () => {
  const fs = memFs({ [FILE]: JSON.stringify({ preferences: {} }) }, { slow: true })
  await Promise.all([patchPreferences({ recentsAgent: false }, ENV, fs), patchPreferences({ showThinking: true }, ENV, fs)])
  assert.deepEqual(await readRegistry(ENV, fs), { preferences: { recentsAgent: false, showThinking: true } })
})

test('a rejected mutation does not wedge the queue for the next caller (#991)', async () => {
  const temp = `${FILE}.${process.pid}.tmp`
  const fs = memFs({ [FILE]: JSON.stringify({ preferences: {} }) }, { failWritesTo: temp })
  await assert.rejects(() => patchPreferences({ recentsAgent: false }, ENV, fs), /ENOSPC/)
  const healthy = memFs({ [FILE]: JSON.stringify({ preferences: {} }) })
  await patchPreferences({ showThinking: true }, ENV, healthy)
  assert.deepEqual(await readPreferences(ENV, healthy), { showThinking: true })
})


test('the registry file is written owner-only, and the mode is set before the rename (#1095)', async () => {
  const fs = memFs()
  await writePreferences({ showThinking: true }, ENV, fs)

  assert.equal(fs.modes.get(FILE), REGISTRY_FILE_MODE)
  // The temp file carried the mode across the rename, so the real path was never world-readable.
  assert.deepEqual([...fs.modes.keys()], [FILE])
})

test('a filesystem that cannot narrow a mode still writes the registry (#1095)', async () => {
  const fs = memFs()
  const noModes: RegistryFs = {
    ...fs,
    chmod: async () => {
      throw new Error('EPERM: the volume keeps no permission bits')
    },
  }
  await writePreferences({ showThinking: true }, ENV, noModes)

  assert.deepEqual(await readPreferences(ENV, noModes), { showThinking: true })
})

