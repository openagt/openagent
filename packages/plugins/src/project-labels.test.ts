import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { projectLabels } from './project-labels.js'

const project = (id: string, path: string, remote?: string) => ({ id, name: (remote ?? path).split(/[\\/]/).pop()!, path, ...(remote ? { remote } : {}) })
const said = (projects: Parameters<typeof projectLabels>[0]) => [...projectLabels(projects).values()]

test('a name no other project has stays as it is; each label is found by the id of its project', () => {
  const labels = projectLabels([project('shop-1', '/home/me/shop'), project('app-1', '/home/me/app')])
  assert.deepEqual([labels.get('shop-1'), labels.get('app-1')], ['shop', 'app'])
})

test('two repositories with the same name say their owner, wherever their folders are (#3080)', () => {
  assert.deepEqual(
    said([
      project('skills-1', '/home/me/projects/skills', 'github.com/brillout/skills'),
      project('openagt-skills-1', '/home/me/projects/openagt-skills', 'github.com/openagt/skills'),
      project('app-1', '/home/me/projects/app', 'github.com/openagt/app'),
    ]),
    ['brillout/skills', 'openagt/skills', 'app'],
  )
  // The name in its own letters, after its owner.
  assert.deepEqual(said([{ ...project('a', '/a', 'github.com/ada/shop'), name: 'Shop' }, { ...project('b', '/b', 'github.com/grace/shop'), name: 'Shop' }]), ['ada/Shop', 'grace/Shop'])
})

test('two repositories with the same owner and name say their host too', () => {
  assert.deepEqual(said([project('a', '/a', 'github.com/ada/shop'), project('b', '/b', 'codeberg.org/ada/shop'), project('c', '/c', 'github.com/grace/shop')]), ['github.com/ada/shop', 'codeberg.org/ada/shop', 'grace/shop'])
})

test('two clones of one repository say their folders, and another repository of the name its owner', () => {
  assert.deepEqual(
    said([project('a', '/home/me/work/shop', 'github.com/ada/shop'), project('b', '/home/me/clients/shop', 'github.com/ada/shop'), project('c', '/home/me/shop', 'github.com/grace/shop')]),
    ['work/shop', 'clients/shop', 'grace/shop'],
  )
})

test('projects with no remote say as many of their folders as each one takes', () => {
  assert.deepEqual(said([project('a', '/home/me/work/shop'), project('b', '/home/me/clients/shop'), project('c', '/home/me/app')]), ['work/shop', 'clients/shop', 'app'])
  assert.deepEqual(said([project('a', '/a/x/shop'), project('b', '/b/x/shop'), project('c', '/c/y/shop')]), ['a/x/shop', 'b/x/shop', 'y/shop'])
  // Every folder of one is another's end: its whole path.
  assert.deepEqual(said([project('a', '/x/shop'), project('b', '/a/x/shop')]), ['/x/shop', 'a/x/shop'])
  // A folder named as another one's owner is not taken for it.
  assert.deepEqual(said([project('a', '/home/ada/shop'), project('b', '/home/ada/projects/shop', 'github.com/ada/shop')]), ['home/ada/shop', 'github.com/ada/shop'])
  assert.deepEqual(said([project('a', 'C:\\work\\shop'), project('b', 'C:\\clients\\shop')]), ['work/shop', 'clients/shop'])
})

test('a project the person named says that name, which clashes with no other', () => {
  assert.deepEqual(said([{ ...project('a', '/home/me/work/shop'), label: 'Shop (work)' }, project('b', '/home/me/clients/shop')]), ['Shop (work)', 'shop'])
})
