import { expect, test } from 'vitest'
import { renderHook } from '@testing-library/react'
import { useHistory } from './history.js'

test('the last thing done is taken back first, and done again; a new thing done leaves nothing to do again; a step that takes time is over before the next starts', async () => {
  const { result } = renderHook(() => useHistory())
  const history = result.current
  const said: string[] = []
  const step = (name: string, wait = 0) => {
    const act = (way: string) => (wait ? new Promise<void>(resolve => setTimeout(() => (said.push(`${way} ${name}`), resolve()), wait)) : void said.push(`${way} ${name}`))
    return { undo: () => act('undo'), redo: () => act('redo') }
  }
  expect(history.undo()).toBe(false)
  history.did(step('drawn'))
  history.did(step('typed', 20))
  history.did(step('moved'))
  // At once where nothing takes time.
  history.undo()
  expect(said).toEqual(['undo moved'])
  // The slow one, then the one after it: in the order asked.
  history.undo()
  history.undo()
  expect(said).toEqual(['undo moved'])
  await new Promise(resolve => setTimeout(resolve, 50))
  expect(said).toEqual(['undo moved', 'undo typed', 'undo drawn'])
  expect(history.undo()).toBe(false)
  history.redo()
  expect(said.at(-1)).toBe('redo drawn')
  history.did(step('coloured'))
  expect(history.redo(), 'what was taken back before a new thing is gone').toBe(false)
  history.undo()
  expect(said.at(-1)).toBe('undo coloured')
})
