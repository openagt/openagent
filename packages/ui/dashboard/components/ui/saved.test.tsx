import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import { SAVED_MS, SavedMark, useSaved, type SaveOutcome } from './saved.js'

// The confirmation of a save (#3142): said once the change is stored, for a few seconds.

let field: ReturnType<typeof useSaved>
function Field() {
  field = useSaved()
  return field.saved ? <SavedMark /> : null
}
const said = () => screen.queryByRole('status')?.textContent ?? null
/** A save under way, and its answer. */
function saving() {
  let answer: (outcome: SaveOutcome) => void = () => {}
  const outcome = field.confirm(new Promise<SaveOutcome>(resolve => (answer = resolve)))
  return (ok: boolean) =>
    act(async () => {
      answer({ ok })
      await outcome
    })
}

beforeEach(() => {
  vi.useFakeTimers()
  render(<Field />)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('the confirmation of a save', () => {
  test('nothing while the save goes, "Saved" once it is stored, and nothing again after a few seconds', async () => {
    let land = async (_ok: boolean) => {}
    act(() => void (land = saving()))
    expect(said()).toBeNull()
    await land(true)
    expect(said()).toBe('Saved')
    act(() => void vi.advanceTimersByTime(SAVED_MS - 1))
    expect(said()).toBe('Saved')
    act(() => void vi.advanceTimersByTime(1))
    expect(said()).toBeNull()
  })

  test('a save that fails is not confirmed, and ends the confirmation of the one before', async () => {
    let land = async (_ok: boolean) => {}
    act(() => void (land = saving()))
    await land(true)
    act(() => void (land = saving()))
    expect(said()).toBeNull()
    await land(false)
    expect(said()).toBeNull()
  })

  test('of two saves in a row, the second one starts the time again', async () => {
    let first = async (_ok: boolean) => {}
    let second = async (_ok: boolean) => {}
    act(() => void (first = saving()))
    act(() => void (second = saving()))
    await first(true)
    act(() => void vi.advanceTimersByTime(SAVED_MS - 100))
    await second(true)
    act(() => void vi.advanceTimersByTime(SAVED_MS - 100))
    expect(said()).toBe('Saved')
  })

  test('a field typed into again takes it back at once', async () => {
    let land = async (_ok: boolean) => {}
    act(() => void (land = saving()))
    await land(true)
    act(() => field.reset())
    expect(said()).toBeNull()
  })
})
