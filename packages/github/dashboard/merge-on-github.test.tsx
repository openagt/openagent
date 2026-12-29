import { describe, expect, test } from 'vitest'
import { prPresses } from './handoff.js'

// Merge PR as the bar offers it where it knows who may merge: the account named beside it, or, where
// no account here may, a link to the request on GitHub in its place, saying why.

const PR = { number: 7, url: 'https://github.com/o/r/pull/7', state: 'OPEN', title: 'Fix' }

describe('who merges, in the bar', () => {
  test('an account here may merge: Merge PR says which', () => {
    expect(prPresses({ pr: PR, merge: true, mergeAs: 'octo' })['merge-pr']).toEqual({ title: 'Merges PR #7 as @octo now, or once its checks pass', note: 'merges as @octo', rank: 20 })
  })

  test('none may: Merge on GitHub opens the request there, says why, and the page is not offered twice', () => {
    const offered = prPresses({ pr: PR, merge: true, mergeOnGithub: { note: '@agent can’t merge here', why: '@agent has no write access to o/r.' } })
    expect(offered['merge-pr']).toEqual({ label: 'Merge on GitHub', href: PR.url, note: '@agent can’t merge here', title: '@agent has no write access to o/r.', rank: 20 })
    expect(offered['pr-page']).toBeUndefined()
    expect(offered['close-pr']).toBeDefined()
  })
})
