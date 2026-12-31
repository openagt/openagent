import { afterEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { renderWithHost } from '@openagt/ui/module/testing'
import { CommentBox } from './CommentBox.js'
import { designsHost } from './test-host.js'

afterEach(cleanup)

function box(more: { ask?: boolean; canAsk?: boolean } = {}) {
  const onSend = vi.fn(async (_text: string, _ask: boolean) => ({ ok: true as const }))
  const onClose = vi.fn()
  renderWithHost(<CommentBox me={{ name: 'Suleiman Shahbari' }} pin={{ left: 100, top: 100 }} card={{ left: 130, top: 80 }} reach={{ name: 'Cart page design', words: 'This session is not running: sending this resumes it.' }} ask={more.ask ?? true} canAsk={more.canAsk ?? true} onSend={onSend} onClose={onClose} />, designsHost(() => null))
  const words = screen.getByRole('textbox', { name: 'Your comment' }) as HTMLTextAreaElement
  const tick = screen.getByRole('checkbox') as HTMLInputElement
  const chip = () => document.querySelector('[data-agent-chip]')
  return { onSend, onClose, words, tick, chip }
}

describe('the comment box', () => {
  test('the chip stands on the words’ first line', () => {
    const { words, chip } = box()
    // Right over the words' box, under the same padding as they are (`py-1.5`), in their size and line: on their baseline.
    expect(chip()!.parentElement).toBe(words.parentElement)
    expect(words.parentElement!.className).not.toMatch(/\bp[ty]?-/)
    expect(chip()!.className).toContain('top-1.5')
    expect(chip()!.className).toContain('text-sm leading-5')
    expect(words.className).toContain('py-1.5')
    expect(words.className).toContain('text-sm')
  })

  test('Escape closes it, from its words and from its tick', () => {
    const { onClose, words, tick } = box()
    fireEvent.keyDown(words, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
    fireEvent.keyDown(tick, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  test('"Ask the agent" and the @agent chip in the words are one: the chip taken out unticks the box, a tick puts it back', async () => {
    const { onSend, words, tick, chip } = box()
    expect(tick.checked).toBe(true)
    expect(chip()?.textContent).toBe('@agent')

    // Backspace at the very start of the words takes the chip out; anywhere else it is the words' own.
    fireEvent.change(words, { target: { value: 'Greener' } })
    words.setSelectionRange(3, 3)
    fireEvent.keyDown(words, { key: 'Backspace' })
    expect(chip(), 'not at the start: the chip stays').toBeTruthy()
    words.setSelectionRange(0, 0)
    fireEvent.keyDown(words, { key: 'Backspace' })
    expect(chip()).toBeNull()
    expect(tick.checked).toBe(false)
    expect(screen.getByRole('button', { name: 'Save the note' })).toBeTruthy()
    expect(screen.getByText('Ask the agent'), 'the tick says what it does, checked or not').toBeTruthy()

    fireEvent.click(tick)
    expect(chip()).toBeTruthy()
    // A press on the chip takes it out too.
    fireEvent.click(chip()!)
    expect(tick.checked).toBe(false)

    // Typed first, "@agent" is the chip, and no part of the words.
    fireEvent.change(words, { target: { value: '@agent Greener' } })
    expect(chip()).toBeTruthy()
    expect(tick.checked).toBe(true)
    expect(words.value).toBe('Greener')
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }))
    await waitFor(() => expect(onSend).toHaveBeenCalledWith('Greener', true))
  })

  test('a pin with the writer’s first letter, the box beside it, no chips: Enter sends, Shift+Enter is a new line, Escape closes it', async () => {
    const { onSend, onClose, words } = box()
    expect(document.querySelector('[data-draft-pin]')!.textContent).toBe('S')
    const card = screen.getByRole('dialog', { name: 'Comment' })
    expect(card.textContent).toBe('@agentAsk the agent')
    fireEvent.change(words, { target: { value: 'Bigger' } })
    fireEvent.keyDown(words, { key: 'Enter', shiftKey: true })
    expect(onSend, 'a new line').not.toHaveBeenCalled()
    fireEvent.keyDown(words, { key: 'Enter' })
    await waitFor(() => expect(onSend).toHaveBeenCalledWith('Bigger', true))
    fireEvent.keyDown(words, { key: 'Escape' })
    expect(onClose).toHaveBeenCalled()
  })

  test('a note on the canvas takes no chip: it cannot go to the agent', () => {
    const { words, tick, chip } = box({ ask: false, canAsk: false })
    expect(tick.disabled).toBe(true)
    fireEvent.change(words, { target: { value: '@agent do it' } })
    expect(chip()).toBeNull()
    expect(words.value).toBe('@agent do it')
  })
})
