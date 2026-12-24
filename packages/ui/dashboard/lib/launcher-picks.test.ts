import { afterEach, describe, expect, test } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { useLauncherPicks } from './launcher-picks.js'

// What was picked for the session about to start (#3072): it goes along between launchers until that session starts.

const launcher = (projectId: string) => renderHook(() => useLauncherPicks(projectId)).result
afterEach(() => {
  const any = launcher('any')
  act(() => any.current[1](null))
})

describe('the picks of the session about to start', () => {
  test('nothing at first; each change keeps the rest, and every launcher drawn has it at once', () => {
    const shop = launcher('shop')
    const blog = launcher('blog')
    expect(shop.current[0]).toEqual({ options: {} })
    act(() => shop.current[1]({ publish: 'pr' }))
    act(() => shop.current[1]({ options: { plugins: { without: ['logs'] } } }))
    expect(shop.current[0]).toEqual({ options: { plugins: { without: ['logs'] } }, publish: 'pr' })
    expect(blog.current[0]).toEqual(shop.current[0])
    act(() => shop.current[1](null))
    expect([shop.current[0], blog.current[0]]).toEqual([{ options: {} }, { options: {} }])
  })

  test("in another project, what names a branch or a skill of the first one's stays behind; back in the first, it is there again", () => {
    const repos = [{ name: 'notes', from: '/w/notes' }]
    const shop = launcher('shop')
    const blog = launcher('blog')
    const picked = {
      github: { account: 'octo', prBase: 'dev' },
      'git-branches': { base: 'dev', repos },
      skills: { project: ['plan'], installed: { style: true } },
    }
    act(() => shop.current[1]({ options: picked }))
    expect(blog.current[0].options).toEqual({ github: { account: 'octo' }, 'git-branches': { repos }, skills: { installed: { style: true } } })
    expect(shop.current[0].options).toEqual(picked)
    // A slice that held nothing else goes whole.
    act(() => shop.current[1]({ options: { 'git-branches': { base: 'dev' } } }))
    expect(blog.current[0].options).toEqual({})
    // A pick in the other project makes the picks that project's.
    act(() => blog.current[1]({ publish: 'nothing' }))
    expect(shop.current[0]).toEqual({ options: {}, publish: 'nothing' })
  })
})
