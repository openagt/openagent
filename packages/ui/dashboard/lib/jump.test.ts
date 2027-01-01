import { describe, expect, test } from 'vitest'
import { foundParts, jumpGroups, projectHotkeys, type JumpRow } from './jump.js'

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

  describe('a word typed with a slip of one letter (#2863)', () => {
    const found = (rows: JumpRow[], query: string) => jumpGroups([{ label: 'All', rows, limit: 10 }], query).flatMap(group => group.items.map(item => item.key))
    const named = [row('sk', 'skillhub'), row('repo', 'brillout/skillhub'), row('vike', 'vike'), row('tf', 'telefunc')]

    test('finds the names it nearly spells: a letter left out, added, changed, or two swapped', () => {
      expect(found(named, 'skilhub')).toEqual(['sk', 'repo'])
      expect(found(named, 'skilllhub')).toEqual(['sk', 'repo'])
      expect(found(named, 'skilkhub')).toEqual(['sk', 'repo'])
      expect(found(named, 'skilhlub')).toEqual(['sk', 'repo'])
      expect(found(named, 'telfunc')).toEqual(['tf'])
    })

    test('lists them under every row the words find as typed', () => {
      const rows = [row('near', 'telefunc'), { ...row('also', 'a session'), also: ['fix-telefnuc'] }, row('exact', 'telefnuc docs')]
      expect(found(rows, 'telefnuc')).toEqual(['exact', 'also', 'near'])
      // The near row's `docs` scores more than the exact one's words, found inside what else finds it.
      expect(found([row('near', 'docs of telefunc'), { ...row('exact', 'api'), also: ['fix-telefnuc', 'olddocs'] }], 'telefnuc docs')).toEqual(['exact', 'near'])
    })

    test('a group that only nearly finds the words goes after every group that finds them as typed: `appea` is Appearance, not the session "app asks" (#2878)', () => {
      const candidates = [
        { label: 'Sessions', rows: [row('a1', 'app asks')], limit: 5 },
        { label: 'Settings', rows: [row('appearance', 'Appearance'), row('accounts', 'Accounts')], limit: 5 },
        { label: 'Projects', rows: [row('app', 'app')], limit: 5 },
      ]
      expect(jumpGroups(candidates, 'appea').map(group => [group.label, group.items.map(item => item.key)])).toEqual([
        ['Settings', ['appearance']],
        ['Sessions', ['a1']],
      ])
      // Its short key typed, a group still comes first, whatever the others find.
      expect(jumpGroups([...candidates, { label: 'Keyed', rows: [{ ...row('k', 'kept'), hotkey: 'appea' }], limit: 5 }], 'appea').map(group => group.label)).toEqual(['Keyed', 'Settings', 'Sessions'])
    })

    test('needs a word of 5 letters, and two slips find nothing', () => {
      expect(found(named, 'vkie')).toEqual([])
      expect(found(named, 'sklhb')).toEqual([])
      expect(found(named, 'skilhab')).toEqual([])
    })

    test('looks in the name only, not in what else finds a row, such as a session’s prompt', () => {
      expect(found([{ ...row('run', 'Fix the rail'), also: ['agent-fix-rail', 'Make the telefunc page load'] }], 'telfunc')).toEqual([])
    })

    test('the name marks where the word nearly is', () => {
      expect(foundParts('brillout/skillhub', 'skilhub')).toEqual([
        { text: 'brillout/', found: false },
        { text: 'skillhub', found: true },
      ])
      expect(foundParts('vike', 'vkie')).toEqual([{ text: 'vike', found: false }])
    })

    test("an accent and the kind of an apostrophe do not count, typed or in the name, and the name's own letters are marked", () => {
      const names = (query: string) => jumpGroups([{ label: 'Sessions', limit: 9, rows: ['Café menu', 'Cafe\u0301 terrace', 'Don’t drop the logs', '한글 문서', '하늘'].map(name => ({ key: name, name })) }], query).flatMap(group => group.items.map(row => row.name))
      expect(names('cafe')).toEqual(['Café menu', 'Cafe\u0301 terrace'])
      expect(names('CAFÉ')).toEqual(['Café menu', 'Cafe\u0301 terrace'])
      expect(names("don't")).toEqual(['Don’t drop the logs'])
      // A letter that only shares its first part with another is another letter.
      expect(names('한')).toEqual(['한글 문서'])
      expect(foundParts('Le Café', 'cafe')).toEqual([{ text: 'Le ', found: false }, { text: 'Café', found: true }])
      expect(foundParts('Cafe\u0301s', 'cafes')).toEqual([{ text: 'Cafés', found: true }])
      // Capitals whose lower case is longer keep every later letter in its place.
      expect(foundParts('İİ menu', 'menu')).toEqual([{ text: 'İİ ', found: false }, { text: 'menu', found: true }])
    })
  })
})
