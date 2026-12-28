import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { parseSkillAddress, refAndPath, refsListed } from './fetch-skill.js'

test("a skill's GitHub address is read: its repository, whether it names a SKILL.md or a folder, and the words after; anything else is no skill's address", () => {
  assert.deepEqual(parseSkillAddress('https://github.com/brillout/skills/blob/5452b7b8feba62c171918642f0f3b38ec9cd954d/skills/human-parsable/SKILL.md'), {
    repo: 'https://github.com/brillout/skills',
    name: 'skills',
    kind: 'blob',
    rest: ['5452b7b8feba62c171918642f0f3b38ec9cd954d', 'skills', 'human-parsable', 'SKILL.md'],
  })
  assert.deepEqual(parseSkillAddress(' https://github.com/me/skills/tree/feature/x/style?tab=readme#top '), { repo: 'https://github.com/me/skills', name: 'skills', kind: 'tree', rest: ['feature', 'x', 'style'] })
  assert.deepEqual(parseSkillAddress('https://github.com/me/style.git'), { repo: 'https://github.com/me/style', name: 'style', rest: [] })
  for (const odd of ['', 'github.com/me/skills', 'http://github.com/me/skills', 'https://gitlab.com/me/skills', 'https://github.com/me', 'https://github.com/me/skills/pulls', 'https://github.com/me/skills/tree/main/a%2F..%2F..%2Fx', 'https://github.com/-me/skills']) {
    assert.equal(parseSkillAddress(odd), undefined, odd)
  }
})

test("the words after blob or tree are the longest branch or tag they start with, then the path; else a commit by its whole id", () => {
  const refs = new Map(['refs/heads/main', 'refs/heads/feature/x', 'refs/heads/feature', 'refs/tags/v1'].map(name => [name, 'a'.repeat(40)]))
  assert.deepEqual(refAndPath(['feature', 'x', 'style'], refs), { ref: 'feature/x', fetch: 'refs/heads/feature/x', path: ['style'] })
  assert.deepEqual(refAndPath(['main'], refs), { ref: 'main', fetch: 'refs/heads/main', path: [] })
  assert.deepEqual(refAndPath(['v1', 'style', 'SKILL.md'], refs), { ref: 'v1', fetch: 'refs/tags/v1', path: ['style', 'SKILL.md'] })
  const commit = '5452b7b8feba62c171918642f0f3b38ec9cd954d'
  assert.deepEqual(refAndPath([commit, 'style'], refs), { ref: commit, fetch: commit, path: ['style'], commit: true })
  assert.equal(refAndPath(['5452b7b', 'style'], refs), undefined, 'a commit by its whole id only')
  assert.equal(refAndPath(['gone', 'style'], refs), undefined)
})

test("a repository's branches and tags, and its default branch, as `git ls-remote --symref` lists them; a tag's peeled line left out", () => {
  const sha = '12fac6c7619ad9f16cceba0fc8c5487c45caa13e'
  const listed = ['ref: refs/heads/feature/x\tHEAD', `${sha}\tHEAD`, `${sha}\trefs/heads/feature/x`, `${sha}\trefs/heads/main`, `${sha}\trefs/tags/v1`, `${sha}\trefs/tags/v1^{}`, ''].join('\n')
  assert.deepEqual(refsListed(listed), { refs: new Map(['HEAD', 'refs/heads/feature/x', 'refs/heads/main', 'refs/tags/v1'].map(name => [name, sha])), head: 'feature/x' })
  assert.deepEqual(refsListed(''), { refs: new Map() }, 'an empty repository: no default branch')
})
