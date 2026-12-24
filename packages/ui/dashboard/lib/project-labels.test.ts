import { describe, it, expect } from 'vitest'
import { projectLabels } from './project-labels.js'

const project = (id: string, path: string, remote?: string) => ({ id, name: (remote ?? path).split(/[\\/]/).pop()!, path, ...(remote ? { remote } : {}) })

describe('projectLabels', () => {
  it('keeps a name no other project has', () => {
    expect(projectLabels([project('shop-1', '/home/me/shop'), project('app-1', '/home/me/app')])).toEqual(
      new Map([
        ['shop-1', 'shop'],
        ['app-1', 'app'],
      ]),
    )
  })

  it('names the parent folder of two projects with the same name', () => {
    const labels = projectLabels([project('shop-1', '/home/me/work/shop'), project('shop-2', '/home/me/clients/shop'), project('app-1', '/home/me/app')])
    expect(labels.get('shop-1')).toBe('work/shop')
    expect(labels.get('shop-2')).toBe('clients/shop')
    expect(labels.get('app-1')).toBe('app')
  })

  it('goes up as many folders as each one takes, when the parents clash too', () => {
    const labels = projectLabels([project('shop-1', '/a/x/shop'), project('shop-2', '/b/x/shop'), project('shop-3', '/c/y/shop')])
    expect(labels.get('shop-1')).toBe('a/x/shop')
    expect(labels.get('shop-2')).toBe('b/x/shop')
    expect(labels.get('shop-3')).toBe('y/shop')
  })

  it('says the whole path of a project whose every folder another one ends with', () => {
    const labels = projectLabels([project('shop-1', '/x/shop'), project('shop-2', '/a/x/shop')])
    expect(labels.get('shop-1')).toBe('/x/shop')
    expect(labels.get('shop-2')).toBe('a/x/shop')
  })

  it('names the owner of two repositories with the same name, wherever their folders are (#3080)', () => {
    const labels = projectLabels([
      project('skills-1', '/home/me/projects/skills', 'github.com/brillout/skills'),
      project('openagt-skills-1', '/home/me/projects/openagt-skills', 'github.com/openagt/skills'),
      project('app-1', '/home/me/projects/app', 'github.com/openagt/app'),
    ])
    expect([...labels.values()]).toEqual(['brillout/skills', 'openagt/skills', 'app'])
  })

  it('writes the name in its own letters, after its owner', () => {
    const labels = projectLabels([{ ...project('a', '/a', 'github.com/ada/shop'), name: 'Shop' }, { ...project('b', '/b', 'github.com/grace/shop'), name: 'Shop' }])
    expect(labels.get('a')).toBe('ada/Shop')
  })

  it('says the host too of two repositories with the same owner and name', () => {
    const labels = projectLabels([project('a', '/a', 'github.com/ada/shop'), project('b', '/b', 'codeberg.org/ada/shop'), project('c', '/c', 'github.com/grace/shop')])
    expect([...labels.values()]).toEqual(['github.com/ada/shop', 'codeberg.org/ada/shop', 'grace/shop'])
  })

  it('names the folders of two clones of one repository, and the owner of another one of the name', () => {
    const labels = projectLabels([project('a', '/home/me/work/shop', 'github.com/ada/shop'), project('b', '/home/me/clients/shop', 'github.com/ada/shop'), project('c', '/home/me/shop', 'github.com/grace/shop')])
    expect([...labels.values()]).toEqual(['work/shop', 'clients/shop', 'grace/shop'])
  })

  it('names the folders of a project with no remote, never as another one\'s owner', () => {
    const labels = projectLabels([project('a', '/home/ada/shop'), project('b', '/home/ada/projects/shop', 'github.com/ada/shop')])
    expect([...labels.values()]).toEqual(['home/ada/shop', 'github.com/ada/shop'])
  })

  it('says the name the person gave a project, which clashes with no other', () => {
    const labels = projectLabels([{ ...project('shop-1', '/home/me/work/shop'), label: 'Shop (work)' }, project('shop-2', '/home/me/clients/shop')])
    expect(labels.get('shop-1')).toBe('Shop (work)')
    expect(labels.get('shop-2')).toBe('shop')
  })

  it('reads a Windows path', () => {
    const labels = projectLabels([project('shop-1', 'C:\\work\\shop'), project('shop-2', 'C:\\clients\\shop')])
    expect(labels.get('shop-1')).toBe('work/shop')
    expect(labels.get('shop-2')).toBe('clients/shop')
  })
})
