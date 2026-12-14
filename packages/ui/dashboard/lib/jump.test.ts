import { describe, expect, test } from 'vitest'
import { jumpGroups, projectHotkeys, type JumpRow } from './jump.js'

const project = (id: string, name: string, addedAt: string) => ({ id, name, addedAt })

/** Each project's key its row shows, by id. */
const shownKeys = (keys: ReturnType<typeof projectHotkeys>) => Object.fromEntries([...keys].flatMap(([id, { hotkey }]) => (hotkey !== undefined ? [[id, hotkey]] : [])))
/** Each project's key its row does not show, the letters on its mark, by id. */
const markKeys = (keys: ReturnType<typeof projectHotkeys>) => Object.fromEntries([...keys].flatMap(([id, { markKey }]) => (markKey !== undefined ? [[id, markKey]] : [])))

describe('projectHotkeys', () => {
  test('each project its first letter, else the letters on its mark, else a longer start of its name, that no project added before it has', () => {
    const keys = projectHotkeys([
      project('fork', 'openagent-fork', '2026-03'),
      project('vike', 'Vike', '2026-01'),
      project('oa', 'openagent', '2026-02'),
      project('react', 'vike-react', '2026-04'),
      project('vr', 'VR', '2026-05'),
    ])
    expect(shownKeys(keys)).toEqual({ vike: 'v', oa: 'o', fork: 'of', react: 'vr' })
  })

  test('a project whose row shows another key has the letters on its mark too, unshown (#2782)', () => {
    const keys = projectHotkeys([project('tp', 'telefunc-playground', '2026-01'), project('sk', 'skills', '2026-02'), project('oa', 'openagent', '2026-03')])
    expect(shownKeys(keys)).toEqual({ tp: 't', sk: 's', oa: 'o' })
    expect(markKeys(keys)).toEqual({ tp: 'tp', sk: 'sk', oa: 'op' })
  })

  test('letters on two marks go to the project whose row shows them, else to the oldest; never all digits', () => {
    const keys = projectHotkeys([
      project('vike', 'vike', '2026-01'),
      project('react', 'vike-react', '2026-02'),
      project('vue', 'vue-router', '2026-03'),
      project('oa', 'openagent', '2026-04'),
      project('ops', 'ops', '2026-05'),
      project('tp', 'telefunc playground', '2026-06'),
      project('tpl', 'telefunc plugin', '2026-07'),
      project('nums', '42', '2026-08'),
    ])
    // vue-router shows VR as vike-react does, which shows `vr` as its key; ops shows `op`, openagent's letters, and
    // telefunc plugin `tp`, telefunc playground's; 42 has no key that is not all digits.
    expect(shownKeys(keys)).toEqual({ vike: 'v', react: 'vr', vue: 'vu', oa: 'o', ops: 'op', tp: 't', tpl: 'tp' })
    expect(markKeys(keys)).toEqual({ vike: 'vi' })
  })

  test('a project added never changes the key of one added before it', () => {
    const before = projectHotkeys([project('oa', 'openagent', '2026-02')])
    const after = projectHotkeys([project('oa', 'openagent', '2026-02'), project('ops', 'ops', '2026-04')])
    expect(after.get('oa')?.hotkey).toBe(before.get('oa')?.hotkey)
    expect(after.get('ops')?.hotkey).toBe('op')
  })

  test('a key is never all digits, those are the recent sessions’, nor ends in a space; a name with every start taken has none', () => {
    const keys = projectHotkeys([project('a', '2fa', '2026-01'), project('b', 'my app', '2026-02'), project('c', 'my', '2026-03'), project('d', 'my apple', '2026-04'), project('e', 'm', '2026-05'), project('f', 'my april', '2026-06')])
    expect(shownKeys(keys)).toEqual({ a: '2f', b: 'm', c: 'my', d: 'ma', f: 'my a' })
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

  test('a row’s unshown key does as its shown one', () => {
    const marked = [candidates[0]!, { label: 'Projects', rows: [{ ...row('p1', 'telefunc-playground', 't'), markKey: 'tp' }, row('p2', 'tpl', 'tpl')], limit: 5 }]
    expect(jumpGroups(marked, 'tp').map(group => [group.label, group.items.map(item => item.key)])).toEqual([['Projects', ['p1', 'p2']]])
  })

  test('nothing typed, the groups keep their order', () => {
    expect(jumpGroups(candidates, '').map(group => group.label)).toEqual(['Recent', 'Projects'])
  })
})
