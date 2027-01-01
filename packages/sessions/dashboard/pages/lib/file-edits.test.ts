import { describe, expect, test } from 'vitest'
import { inCopy, inProject, sumEdits, type FileEdit } from './file-edits.js'

const WS = '/repo/.branches/agent-1'
const edit = (path: string, added: number, removed: number, created = false): FileEdit => ({ path, added, removed, ...(created ? { created: true as const } : {}) })

describe('inCopy', () => {
  test('a path inside the copy is said from the copy; any other is left as it is', () => {
    expect(inCopy(`${WS}/docs/A.md`, WS)).toBe('docs/A.md')
    expect(inCopy(`${WS}/docs/A.md`, `${WS}/`)).toBe('docs/A.md')
    expect(inCopy('/elsewhere/A.md', WS)).toBe('/elsewhere/A.md')
    expect(inCopy(`${WS}-other/A.md`, WS)).toBe(`${WS}-other/A.md`)
    expect(inCopy('/x/A.md', undefined)).toBe('/x/A.md')
  })
})

describe('inProject', () => {
  test('a file the agent wrote outside its copy is no change of the session\'s; a relative path and an unknown copy are kept', () => {
    expect(inProject(`${WS}/docs/A.md`, WS)).toBe(true)
    // A plan the agent saved beside its copy.
    expect(inProject('/tmp/agent-2026-10-16T15-21-13-205Z-plan.md', WS)).toBe(false)
    expect(inProject(`${WS}-other/A.md`, WS)).toBe(false)
    expect(inProject('docs/A.md', WS)).toBe(true)
    expect(inProject('/tmp/A.md', undefined)).toBe(true)
  })

})

describe('sumEdits', () => {
  test('drops what was written outside the copy, and says the rest from the copy', () => {
    expect(sumEdits([edit('/tmp/agent-1-plan.md', 63, 0, true), edit(`${WS}/index.html`, 21, 0)], WS)).toEqual([{ path: 'index.html', name: 'index.html', added: 21, removed: 0, created: false }])
    expect(sumEdits([edit('/home/me/.claude/memory/MEMORY.md', 3, 3)], WS)).toEqual([])
  })

  test('a file edited several times is one file, its edits summed, in the order first changed', () => {
    expect(sumEdits([edit(`${WS}/A.md`, 2, 1), edit(`${WS}/B.md`, 1, 0), edit(`${WS}/A.md`, 3, 2)], WS).map(file => [file.path, file.added, file.removed])).toEqual([['A.md', 5, 3], ['B.md', 1, 0]])
  })

  test('a file the edits made holds its lines added less the ones removed again, and removed none', () => {
    expect(sumEdits([edit(`${WS}/NEW.md`, 3, 0, true), edit(`${WS}/NEW.md`, 2, 1)], WS)).toEqual([{ path: 'NEW.md', name: 'NEW.md', added: 4, removed: 0, created: true }])
  })

  test('no edit, no file', () => {
    expect(sumEdits([], WS)).toEqual([])
  })
})
