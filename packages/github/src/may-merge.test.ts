import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { GhRunner } from './gh.js'
import { readMayMerge } from './may-merge.js'

// Whether an account may merge: write access, and no ruleset that forbids it to update the branch.
// gh is scripted with what GitHub answers, its `--jq` applied.

/** GitHub with `o/r`, its default branch `main`: whether the account may write, the ids of the rulesets that restrict updates of each branch, and what each says of the account. */
function github(opts: { write?: boolean; restricting?: Record<string, number[] | Error>; bypass?: Record<number, string> }): { gh: GhRunner; asked: string[] } {
  const asked: string[] = []
  const gh: GhRunner = async args => {
    const path = args[1] ?? ''
    asked.push(path)
    if (path === 'repos/o/r') return `${opts.write ?? true}\tmain\n`
    const branch = /^repos\/o\/r\/rules\/branches\/([^/?]+)\?per_page=100$/.exec(path)?.[1]
    if (branch !== undefined) {
      const ids = opts.restricting?.[decodeURIComponent(branch)] ?? []
      if (ids instanceof Error) throw ids
      return ids.map(id => `${id}\n`).join('')
    }
    const id = /^repos\/o\/r\/rulesets\/(\d+)$/.exec(path)?.[1]
    if (id !== undefined) return JSON.stringify({ name: `Ruleset ${id}`, bypass: opts.bypass?.[Number(id)] ?? null, url: id === '3' ? null : `https://github.com/o/r/rules/${id}` })
    throw new Error(`unexpected gh ${args.join(' ')}`)
  }
  return { gh, asked }
}

test('without write access: no merge, and no ruleset is asked for', async () => {
  const { gh, asked } = github({ write: false, restricting: { main: [1] }, bypass: { 1: 'never' } })
  assert.deepEqual(await readMayMerge('o/r', undefined, '/r', gh), { write: false, merge: false })
  assert.deepEqual(asked, ['repos/o/r'])
})

test('a ruleset that restricts updates of the branch forbids the merge only where the account can never bypass it (#3225)', async () => {
  assert.deepEqual(await readMayMerge('o/r', undefined, '/r', github({}).gh), { write: true, merge: true })
  const forbidden = { write: true, merge: false, ruleset: { name: 'Ruleset 1', branch: 'main', url: 'https://github.com/o/r/rules/1' } }
  assert.deepEqual(await readMayMerge('o/r', undefined, '/r', github({ restricting: { main: [1] }, bypass: { 1: 'never' } }).gh), forbidden)
  for (const bypass of ['always', 'pull_requests_only', 'exempt']) {
    assert.deepEqual(await readMayMerge('o/r', undefined, '/r', github({ restricting: { main: [1] }, bypass: { 1: bypass } }).gh), { write: true, merge: true }, bypass)
  }
  // One it may bypass, and one it may not, whose page GitHub does not name.
  assert.deepEqual(await readMayMerge('o/r', undefined, '/r', github({ restricting: { main: [2, 3] }, bypass: { 2: 'always', 3: 'never' } }).gh), { write: true, merge: false, ruleset: { name: 'Ruleset 3', branch: 'main' } })
})

test('the rulesets of the branch the merge goes into count, not those of the default branch', async () => {
  const rules = { restricting: { main: [1], 'release/1.0': [2] }, bypass: { 1: 'never', 2: 'never' } }
  assert.deepEqual(await readMayMerge('o/r', 'dev', '/r', github(rules).gh), { write: true, merge: true })
  const { gh, asked } = github(rules)
  assert.equal((await readMayMerge('o/r', 'release/1.0', '/r', gh)).ruleset?.name, 'Ruleset 2')
  assert.ok(asked.includes('repos/o/r/rules/branches/release%2F1.0?per_page=100'))
})

test('a private repository whose plan has no rulesets has none; any other failure to read them is said', async () => {
  const plan = new Error('gh: Upgrade to GitHub Pro or make this repository public to enable this feature. (HTTP 403)')
  assert.deepEqual(await readMayMerge('o/r', undefined, '/r', github({ restricting: { main: plan } }).gh), { write: true, merge: true })
  await assert.rejects(readMayMerge('o/r', undefined, '/r', github({ restricting: { main: new Error('HTTP 502') } }).gh), /HTTP 502/)
})
