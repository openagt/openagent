import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { REPOS_LIMIT, listPublicRepos, type PublicFetch } from './repos.js'

// A person's own account's public repositories, read from GitHub's public API with no login.

const row = (name: string, pushed: string, extra: Record<string, unknown> = {}) => ({ full_name: `brillout/${name}`, html_url: `https://github.com/brillout/${name}`, private: false, pushed_at: pushed, description: ' ', ...extra })

function pages(answers: unknown[][], asked: string[] = []): PublicFetch {
  return async (url, init) => {
    asked.push(url)
    assert.equal(init.headers['authorization'], undefined, 'no login')
    const page = Number(new URL(url).searchParams.get('page'))
    return { ok: true, status: 200, json: async () => answers[page - 1] ?? [] }
  }
}

test('the public repositories a user owns, newest pushed first; a row that is not public or not a repository is left out', async () => {
  const asked: string[] = []
  const repos = await listPublicRepos(
    'brillout',
    pages([[row('vike', '2026-01-01T00:00:00Z'), row('skills', '2026-12-01T00:00:00Z', { description: 'My skills' }), row('hidden', '2026-12-02T00:00:00Z', { private: true }), { full_name: 'no/url' }]], asked),
  )
  assert.deepEqual(repos, [
    { address: 'github.com/brillout/skills', url: 'https://github.com/brillout/skills', private: false, pushedAt: '2026-12-01T00:00:00Z', description: 'My skills' },
    { address: 'github.com/brillout/vike', url: 'https://github.com/brillout/vike', private: false, pushedAt: '2026-01-01T00:00:00Z' },
  ])
  assert.deepEqual(asked, ['https://api.github.com/users/brillout/repos?type=owner&sort=pushed&per_page=100&page=1'], 'a page that is not full is the last')
})

test('read page by page, at most REPOS_LIMIT', async () => {
  const full = (page: number) => Array.from({ length: 100 }, (_, n) => row(`r${page}-${n}`, '2026-01-01T00:00:00Z'))
  const asked: string[] = []
  const repos = await listPublicRepos('brillout', pages([full(1), full(2), full(3), full(4)], asked))
  assert.equal(repos.length, REPOS_LIMIT)
  assert.equal(asked.length, 3)
})

test('GitHub refusing (a user that is not there, too many reads in an hour) is said, not an empty list', async () => {
  await assert.rejects(listPublicRepos('brillout', async () => ({ ok: false, status: 403, json: async () => ({}) })), /GitHub did not list brillout's public repositories: GitHub answered 403/)
})
