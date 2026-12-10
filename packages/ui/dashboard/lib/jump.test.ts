import { describe, expect, test } from 'vitest'
import { jumpGroups, projectHotkeys, type JumpRow } from './jump.js'

const project = (id: string, name: string, addedAt: string) => ({ id, name, addedAt })

describe('projectHotkeys', () => {
  test('each project its first letter, else the letters on its mark, else a longer start of its name, that no project added before it has', () => {
    const keys = projectHotkeys([
      project('fork', 'openagent-fork', '2026-03'),
      project('vike', 'Vike', '2026-01'),
      project('oa', 'openagent', '2026-02'),
      project('react', 'vike-react', '2026-04'),
      project('vr', 'VR', '2026-05'),
    ])
    expect(Object.fromEntries(keys)).toEqual({ vike: 'v', oa: 'o', fork: 'of', react: 'vr' })
  })

  test('a project added never changes the key of one added before it', () => {
    const before = projectHotkeys([project('oa', 'openagent', '2026-02')])
    const after = projectHotkeys([project('oa', 'openagent', '2026-02'), project('ops', 'ops', '2026-04')])
    expect(after.get('oa')).toBe(before.get('oa'))
    expect(after.get('ops')).toBe('op')
  })

  test('a key is never all digits, those are the recent sessions’, nor ends in a space; a name with every start taken has none', () => {
    const keys = projectHotkeys([project('a', '2fa', '2026-01'), project('b', 'my app', '2026-02'), project('c', 'my', '2026-03'), project('d', 'my apple', '2026-04'), project('e', 'm', '2026-05'), project('f', 'my april', '2026-06')])
    expect(Object.fromEntries(keys)).toEqual({ a: '2f', b: 'm', c: 'my', d: 'ma', f: 'my a' })
  })
})

describe('jumpGroups', () => {
  const row = (key: string, name: string, hotkey?: string): JumpRow => ({ key, name, ...(hotkey !== undefined ? { hotkey } : {}) })
  const candidates = [
    { label: 'Recent', rows: [row('r1', 'Move the cart', '0'), row('r2', 'Write a post', '1')], limit: 5 },
    { label: 'Projects', rows: [row('p1', 'shop', 's'), row('p2', 'vike', 'v')], limit: 5 },
  ]

  test('the row whose key is typed is first, its group first, and what the words find stays under it', () => {
    expect(jumpGroups(candidates, 'v').map(group => [group.label, group.items.map(item => item.key)])).toEqual([
      ['Projects', ['p2']],
      ['Recent', ['r1']],
    ])
  })

  test('a key finds its row though its name has none of it', () => {
    expect(jumpGroups(candidates, ' 1 ').map(group => group.items.map(item => item.key))).toEqual([['r2']])
  })

  test('nothing typed, the groups keep their order', () => {
    expect(jumpGroups(candidates, '').map(group => group.label)).toEqual(['Recent', 'Projects'])
  })
})
