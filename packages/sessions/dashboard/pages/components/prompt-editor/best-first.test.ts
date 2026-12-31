import { expect, test } from 'vitest'
import { bestFirst } from './best-first.js'

test('of the files that have what was typed, the one called it is first, then the names that start with it, that have it at a word, that have it, then the folders', () => {
  const files = ['e2e/smoke-jump.test.ts', 'jump/readme.md', 'ui/JumpDetails.tsx', 'ui/lib/rejumped.ts', 'ui/lib/jump.test.ts', 'ui/lib/jump.ts', 'ui/openJump.ts', 'other.ts']
  expect(bestFirst(files, 'jump', file => file, { shorterFirst: true })).toEqual(['ui/lib/jump.ts', 'ui/JumpDetails.tsx', 'ui/lib/jump.test.ts', 'ui/openJump.ts', 'e2e/smoke-jump.test.ts', 'ui/lib/rejumped.ts', 'jump/readme.md'])
  // Typed with its folder, or its ending.
  expect(bestFirst(files, 'lib/jump.ts', file => file, { shorterFirst: true })).toEqual(['ui/lib/jump.ts'])
  expect(bestFirst(['src/dashboard/open-in-app.ts', 'src/app.ts', 'dashboard/App.tsx'], 'app.ts', file => file, { shorterFirst: true })[0]).toBe('src/app.ts')
  // Of two files of one name, the one nearer the top.
  expect(bestFirst(['packages/ask/package.json', 'package.json'], 'package', file => file, { shorterFirst: true })[0]).toBe('package.json')
})

test('names of one rank stay in the order they were in; nothing typed leaves them all as they are', () => {
  const names = ['create', 'reply', 'review', 'compare']
  expect(bestFirst(names, 're', name => name)).toEqual(['reply', 'review', 'create', 'compare'])
  expect(bestFirst(names, '', name => name)).toEqual(names)
  expect(bestFirst(names, 'x', name => name)).toEqual([])
})
