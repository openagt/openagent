import { afterEach, describe, expect, test, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { forgetRemembered, type ModuleCallResult } from '@openagt/ui/module'
import { fakeHost, renderWithHost } from '@openagt/ui/module/testing'
import type { Handoff } from '../src/handoff.js'
import { HandoffSummary } from './HandoffSummary.js'

// What an ended session left on its branch, in its project's row above its message box.

/** A session that did real work, on a repo with a remote, not pushed yet. */
const worked: Handoff = {
  branch: 'openagent/dark-mode',
  exists: true,
  base: 'origin/main',
  commits: [{ sha: 'a'.repeat(40), short: 'aaaaaaa', subject: 'add dark mode' }],
  files: [{ path: 'src/theme.ts', insertions: 12, deletions: 3, binary: false }],
  insertions: 12,
  deletions: 3,
  empty: false,
  hasRemote: true,
  pushed: false,
  merged: false,
}
const nothing = { commits: [], files: [], insertions: 0, deletions: 0, empty: true }

afterEach(() => {
  cleanup()
  forgetRemembered()
})

describe('HandoffSummary', () => {
  test('the size of the change, with how many commits and files as its hover; never the commits, the files or the branch name, which the bar already says (#1023)', () => {
    render(<HandoffSummary handoff={worked} />)
    expect(screen.getByLabelText('1 commit · 1 file')).toBeTruthy()
    expect(screen.getByText('+12')).toBeTruthy()
    expect(screen.getByText('−3')).toBeTruthy()
    // A screen reader says the pair in words, not as its signs.
    expect(screen.getByText('12 lines added, 3 removed')).toBeTruthy()
    expect(screen.queryByText('add dark mode')).toBeNull()
    expect(screen.queryByText('src/theme.ts')).toBeNull()
    expect(screen.queryByText('openagent/dark-mode')).toBeNull()
    cleanup()
    render(<HandoffSummary handoff={{ ...worked, pushed: true }} />)
    expect(screen.getByTitle('1 commit · 1 file · pushed')).toBeTruthy()
  })

  test('a count of none is not drawn: a session that only added lines says what it added', () => {
    render(<HandoffSummary handoff={{ ...worked, files: [{ path: 'src/login.ts', insertions: 1, deletions: 0, binary: false }], insertions: 1, deletions: 0 }} />)
    expect(screen.getByText('+1')).toBeTruthy()
    expect(screen.queryByText('−0')).toBeNull()
    expect(screen.getByText('1 line added')).toBeTruthy()
  })

  test('the words with no change to count: no changes (never "merged", which git says of a branch with no commit too), commits that cancel out, a branch gone', () => {
    const said = (handoff: Handoff) => {
      cleanup()
      return render(<HandoffSummary handoff={handoff} />).container.textContent
    }
    expect(said({ ...worked, ...nothing })).toBe('no changes')
    expect(said({ ...worked, ...nothing, pushed: true, merged: true })).toBe('no changes')
    expect(said({ ...worked, files: [], insertions: 0, deletions: 0, empty: true })).toBe('1 commit·no change left')
    expect(said({ ...worked, exists: false })).toBe('branch gone')
    expect(said({ ...worked, exists: false, unchanged: true })).toBe('no changes')
  })

  test('nothing where the press beside it says it: files left uncommitted on an empty branch, and landed work whose branch went with it', () => {
    expect(render(<HandoffSummary handoff={{ ...worked, ...nothing, pendingFiles: ['index.html'] }} />).container.textContent).toBe('')
    cleanup()
    expect(render(<HandoffSummary handoff={{ ...worked, ...nothing, merged: true, pendingFiles: ['index.html'] }} />).container.textContent).toBe('')
    cleanup()
    expect(render(<HandoffSummary handoff={{ ...worked, exists: false, landed: true }} />).container.textContent).toBe('')
  })
})
