import { afterEach, describe, expect, test } from 'vitest'
import { cleanup, fireEvent, screen } from '@testing-library/react'
import { forgetRemembered } from '@openagt/ui/module'
import { renderWithHost } from '@openagt/ui/module/testing'
import { askText, replyText } from '../src/ask.js'
import type { Design } from '../src/design.js'
import type { Comment } from '../src/thread.js'
import { AskRow, askOf } from './AskRow.js'
import module from './index.js'
import { designsHost } from './test-host.js'

afterEach(() => {
  cleanup()
  forgetRemembered()
})

const design: Design = { title: 'Cart page options', status: 'open', boards: [{ file: 'a.html', title: 'A · Side', x: 0, y: 0, w: 1280, h: 800 }] }
const folder = '2026-12-11_cart'
const comment: Comment = {
  id: 'c1',
  kind: 'ask',
  board: 'a.html',
  at: [0, 0],
  marks: [],
  by: { name: 'Ana Lee' },
  made: '2026-12-12T10:00:00.000Z',
  text: 'Make the button green',
  replies: [
    { by: { name: 'Agent' }, at: '2026-12-12T10:02:00.000Z', text: 'Done: A2 has it green.', agent: true },
    { by: { name: 'Ana Lee' }, at: '2026-12-12T10:05:00.000Z', text: 'Greener' },
    { by: { name: 'Agent' }, at: '2026-12-12T10:06:00.000Z', text: 'Greener now.', agent: true },
    { by: { name: 'Ana Lee' }, at: '2026-12-12T10:09:00.000Z', text: 'Still greener' },
  ],
}

describe("a comment sent to the agent, in its session's Log", () => {
  test('is one short row: where it was asked, the person’s words and the agent’s answer from the thread; opened, it links back to the comment', async () => {
    const host = designsHost(name => (name === 'comments' ? [comment] : null))
    renderWithHost(<AskRow projectId="p" sessionId="session-1" working={false} text={askText(design, folder, comment, '/data/c1.png')} at="2026-12-12T10:00:01.000Z" />, host)
    const row = screen.getByRole('button', { name: 'Asked in Cart page options' })
    expect(row.getAttribute('aria-expanded')).toBe('false')
    // Closed already, the words and the answer, a few lines of each; nothing else of what the agent was sent.
    expect(screen.getByText('Make the button green').className).toContain('line-clamp-3')
    const answer = await screen.findByText('Done: A2 has it green.')
    expect(answer.className).toContain('line-clamp-4')
    expect(document.body.textContent).toBe('Asked in Cart page optionsMake the button greenThe agent answeredDone: A2 has it green.')
    expect(screen.queryByRole('link', { name: 'Open the comment' })).toBeNull()

    fireEvent.click(row)
    expect(screen.getByText('Done: A2 has it green.').className).not.toContain('line-clamp')
    expect(document.body.textContent).not.toMatch(/designs answer|Board:|Picture:/)
    const link = screen.getByRole('link', { name: 'Open the comment' })
    expect(link.getAttribute('href')).toBe('/p/designs/2026-12-11_cart/c1')
    fireEvent.click(link)
    expect(host.openPage).toHaveBeenCalledWith('designs', ['2026-12-11_cart', 'c1'], 'p')
  })

  test('a reply in the thread shows the answer to that reply, by when it was sent; one not answered says so', async () => {
    const host = designsHost(name => (name === 'comments' ? [comment] : null))
    renderWithHost(<AskRow projectId="p" sessionId="session-1" working={false} text={replyText(design, folder, comment, 'Greener', 'Ana Lee')} at="2026-12-12T10:05:01.000Z" />, host)
    fireEvent.click(screen.getByRole('button', { name: 'Replied in Cart page options' }))
    expect(await screen.findByText('Greener now.')).toBeTruthy()
    expect(screen.queryByText('Done: A2 has it green.')).toBeNull()
    cleanup()

    renderWithHost(<AskRow projectId="p" sessionId="session-1" working={false} text={replyText(design, folder, comment, 'Still greener', 'Ana Lee')} at="2026-12-12T10:09:01.000Z" />, host)
    fireEvent.click(screen.getByRole('button', { name: 'Replied in Cart page options' }))
    expect(await screen.findByText('No answer yet')).toBeTruthy()
    cleanup()
    forgetRemembered()
    // While the agent works on it, the row says so, and reads the thread again until the answer is there.
    renderWithHost(<AskRow projectId="p" sessionId="session-1" working text={replyText(design, folder, comment, 'Still greener', 'Ana Lee')} at="2026-12-12T10:09:01.000Z" />, host)
    expect((await screen.findByText('Working…')).className).toContain('text-shimmer')
    expect(askOf(comment, { kind: 'reply' }, undefined)?.text, 'no time known: the last reply').toBe('Still greener')
    expect(askOf(comment, { kind: 'rethink' }, undefined)).toBeUndefined()
  })

  test('a comment deleted since says so, with no link; any other message is not the module\'s', async () => {
    const host = designsHost(name => (name === 'comments' ? [] : null))
    renderWithHost(<AskRow projectId="p" sessionId="session-1" working={false} text={askText(design, folder, comment, undefined)} />, host)
    fireEvent.click(screen.getByRole('button', { name: 'Asked in Cart page options' }))
    expect(await screen.findByText('The comment was deleted')).toBeTruthy()
    expect(screen.queryByRole('link', { name: 'Open the comment' })).toBeNull()

    const place = module.hooks['ui.view']!.find(view => view.place === 'chat.message')!
    expect('sent' in place && place.sent(askText(design, folder, comment, undefined))).toBe(true)
    expect('sent' in place && place.sent('Make the cart page')).toBe(false)
    // Answered in the comment's thread, the chat is told: it does not say the answer a second time.
    const answered = (command: string, failed?: true) => 'answered' in place && place.answered?.(askText(design, folder, comment, undefined), [{ command: 'designs put 2026-12-11_cart/a.html < a.html' }, { command, ...(failed ? { failed } : {}) }])
    expect(answered('designs answer 2026-12-11_cart c1 < answer.md')).toBe(true)
    expect(answered("cd /tmp && printf 'Done' | designs answer '2026-12-11_cart' c1")).toBe(true)
    expect(answered('designs answer 2026-12-11_cart c1 < answer.md', true), 'the answer failed').toBe(false)
    expect(answered('designs answer 2026-12-11_cart c12 < answer.md'), 'another comment').toBe(false)
    expect(answered('designs comments 2026-12-11_cart')).toBe(false)
  })
})
