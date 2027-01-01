import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import type { KeyboardEvent, ReactElement } from 'react'
import { continuationPrompt } from '@openagt/agent-driver/browser'
import type { UiQuestion, UiQuestionProps } from '@openagt/ui/module'
import { fakeHost, OpenAgentDown, renderWithHost, type FakeHost } from '@openagt/ui/module/testing'
import { QuestionCard } from './QuestionCard.js'

// The question's card: what it offers, how it is answered (through the module's own server part,
// whose call the host fakes here), and its keys.

let host: FakeHost
beforeEach(() => {
  host = fakeHost('@openagt/ask')
})
afterEach(() => {
  cleanup()
  // An answer not sent is kept there, for the next look at the question.
  localStorage.clear()
})

/** The server part answers the call so: what the agent was told, or why nothing was. */
const answers = (answered: { ok: true; said: string } | { ok: false; error: string }) => host.call.mockResolvedValue({ ok: true, output: answered })
/** The answer the card sent, as its call of the server part carried it. */
const sent = (answer: object, question = choice.id) => ['p1', 'answer', { sessionId: 'r1', question, ...answer }]
const render = (ui: ReactElement) => renderWithHost(ui, host)

const choice = {
  id: 'q1',
  title: 'Which database?',
  options: [
    { id: 'pg', label: 'Postgres', detail: 'What production runs' },
    { id: 'lite', label: 'SQLite' },
  ],
  recommended: 'pg',
}
const several = { id: 'q2', title: 'Which checks?', multi: true, options: [{ id: 'lint', label: 'Lint', default: true }, { id: 'tests', label: 'Tests' }] }
const panel = (over: Partial<Parameters<typeof QuestionCard>[0]> = {}) => <QuestionCard projectId="p1" sessionId="r1" question={choice} {...over} />
const option = (name: RegExp) => screen.getByRole('radio', { name })

describe('QuestionCard', () => {
  test('it shows the title, a row per option with its description, an "Other" row and Submit alone; no number is drawn', () => {
    render(panel())
    expect(screen.getByRole('region', { name: 'Which database?' })).toBeTruthy()
    const rows = within(screen.getByRole('radiogroup', { name: 'Which database?' })).getAllByRole('listitem')
    expect(rows.map(row => row.textContent)).toEqual(['PostgresRecommendedWhat production runs', 'SQLite', 'Other'])
    expect(option(/Postgres/).getAttribute('aria-describedby')).toBe(screen.getByText('What production runs').id)
    // Its field opens only once "Other" is picked.
    expect(screen.queryByLabelText('Your own answer')).toBeNull()
    expect(screen.getAllByRole('button').map(b => b.textContent)).toEqual(['Submit'])
  })


  test('Submit names its keys where there is a keyboard, never on a touch screen or at a phone\'s width, as the message box does', () => {
    render(panel({ active: true }))
    const keys = screen.getByRole('button', { name: 'Submit' }).querySelector('kbd')!.parentElement!
    // Each pointer's display by name: a plain `flex` would be put back by a module's own `.flex`, loaded after it.
    expect(keys.className.split(' ')).toEqual(expect.arrayContaining(['md:not-pointer-coarse:flex', 'pointer-coarse:hidden', 'max-md:hidden']))
    expect(keys.className.split(' ')).not.toContain('flex')
  })

  /** A question asked with two others, the last taking several answers. */
  const call = {
    ...choice,
    next: [
      { title: 'Who signs up?', options: [{ id: 'all', label: 'Anyone' }, { id: 'invited', label: 'Invited only' }] },
      { title: 'Which checks?', multi: true, options: [{ id: 'lint', label: 'Lint' }, { id: 'tests', label: 'Tests' }] },
    ],
  }
  const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement

  test('the questions asked with it are all in the same card, one under the other, and every answer is sent at once on Submit (#3223)', async () => {
    const said = 'You paused to ask 3 questions.'
    answers({ ok: true, said })
    const onSaid = vi.fn()
    render(panel({ question: call, onSaid }))
    expect(screen.getAllByRole('heading').map(h => h.textContent)).toEqual(['1.Which database?', '2.Who signs up?', '3.Which checks?'])
    // Only a recommended option is picked for the person.
    expect(option(/Postgres/).getAttribute('aria-checked')).toBe('true')
    expect(option(/Anyone/).getAttribute('aria-checked')).toBe('false')
    expect(screen.getByText('Not answered: 2, 3')).toBeTruthy()
    fireEvent.click(option(/SQLite/))
    fireEvent.click(option(/Invited only/))
    expect(option(/SQLite/).getAttribute('aria-checked')).toBe('true')
    fireEvent.click(screen.getByRole('checkbox', { name: 'Lint' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Tests' }))
    expect(screen.queryByText(/Not answered/)).toBeNull()
    expect(host.call).not.toHaveBeenCalled()
    fireEvent.click(button('Submit'))
    await waitFor(() => expect(host.call).toHaveBeenCalledWith(...sent({ picked: 'lite', next: [{ picked: 'invited' }, { picked: ['lint', 'tests'] }] })))
    expect(host.call).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(onSaid).toHaveBeenCalledWith(said))
    expect(screen.queryByRole('region')).toBeNull()
  })

  test('a question left alone is sent as unanswered, never as an option the person did not pick (#3223)', async () => {
    answers({ ok: true, said: 'You paused to ask 3 questions.' })
    render(panel({ question: call }))
    fireEvent.click(option(/Invited only/))
    fireEvent.click(button('Submit'))
    await waitFor(() => expect(host.call).toHaveBeenCalledWith(...sent({ picked: 'pg', next: [{ picked: 'invited' }, {}] })))
  })

  test('with no question answered there is nothing to submit, nor while an "Other" has no words', () => {
    render(panel({ question: { ...call, recommended: undefined as never } }))
    expect(screen.getByText('Not answered: 1, 2, 3')).toBeTruthy()
    expect(button('Submit').disabled).toBe(true)
    fireEvent.click(option(/SQLite/))
    expect(button('Submit').disabled).toBe(false)
    fireEvent.click(screen.getByRole('checkbox', { name: 'Other' }))
    expect(screen.getByText('Type your answer to question 3')).toBeTruthy()
    expect(button('Submit').disabled).toBe(true)
  })

  test('of several questions, the number keys pick in the one the focus was in last, and Enter in its "Other" goes on to the next', () => {
    render(panel({ question: call, active: true }))
    fireEvent.keyDown(window, { key: '2' })
    expect(option(/SQLite/).getAttribute('aria-checked')).toBe('true')
    act(() => option(/Anyone/).focus())
    fireEvent.keyDown(option(/Anyone/), { key: '2' })
    expect(option(/Invited only/).getAttribute('aria-checked')).toBe('true')
    expect(option(/SQLite/).getAttribute('aria-checked')).toBe('true')
    fireEvent.keyDown(window, { key: '3' })
    const other = screen.getByLabelText('Your own answer')
    fireEvent.change(other, { target: { value: 'Members' } })
    fireEvent.keyDown(other, { key: 'Enter' })
    expect(document.activeElement).toBe(screen.getByRole('checkbox', { name: 'Lint' }))
    expect(host.call).not.toHaveBeenCalled()
  })

  test('a number pressed while a menu or a dialog is open over the page is that one’s: it picks no answer behind it', () => {
    render(<>{panel({ active: true })}<div role="menu" data-overlay="menu" data-testid="menu" /></>)
    fireEvent.keyDown(screen.getByTestId('menu'), { key: '2' })
    fireEvent.keyDown(window, { key: 'Enter', ctrlKey: true })
    expect(option(/SQLite/).getAttribute('aria-checked')).toBe('false')
    expect(host.call).not.toHaveBeenCalled()
  })

  test('what is picked and typed is still there after a look at another session or a reload, until it is sent', async () => {
    const first = render(panel({ question: call }))
    fireEvent.click(option(/SQLite/))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Tests' }))
    fireEvent.click(screen.getAllByRole('radio', { name: 'Other' })[1]!)
    fireEvent.change(screen.getByLabelText('Your own answer'), { target: { value: 'Members, then everyone' } })
    first.unmount()

    // Another session's question of the same id is its own.
    const other = render(panel({ question: call, sessionId: 'r2' }))
    expect(option(/SQLite/).getAttribute('aria-checked')).toBe('false')
    other.unmount()

    answers({ ok: true, said: 'You paused to ask 3 questions.' })
    const again = render(panel({ question: call }))
    expect(option(/SQLite/).getAttribute('aria-checked')).toBe('true')
    expect(screen.getByRole('checkbox', { name: 'Tests' }).getAttribute('aria-checked')).toBe('true')
    expect((screen.getByLabelText('Your own answer') as HTMLTextAreaElement).value).toBe('Members, then everyone')
    fireEvent.click(button('Submit'))
    await waitFor(() => expect(host.call).toHaveBeenCalledWith(...sent({ picked: 'lite', next: [{ words: 'Members, then everyone' }, { picked: ['tests'] }] })))
    await waitFor(() => expect(screen.queryByRole('region')).toBeNull())
    again.unmount()
    render(panel({ question: call }))
    expect(option(/SQLite/).getAttribute('aria-checked'), 'sent, nothing of it is kept').toBe('false')
  })

  test('an answer refused is still kept, and one given another way is let go', async () => {
    answers({ ok: false, error: 'The session is not there.' })
    const first = render(panel())
    fireEvent.click(option(/SQLite/))
    fireEvent.click(button('Submit'))
    await screen.findByText('The session is not there.')
    first.unmount()
    const again = render(panel())
    expect(option(/SQLite/).getAttribute('aria-checked')).toBe('true')
    again.unmount()
    render(panel({ answered: 'message' })).unmount()
    render(panel())
    expect(option(/Postgres/).getAttribute('aria-checked')).toBe('true')
  })

  test('a number held down picks once', () => {
    render(panel({ question: several, active: true }))
    fireEvent.keyDown(window, { key: '2' })
    for (let i = 0; i < 3; i++) fireEvent.keyDown(window, { key: '2', repeat: true })
    expect(screen.getByRole('checkbox', { name: 'Tests' }).getAttribute('aria-checked')).toBe('true')
  })

  test('a single question has no number', () => {
    render(panel())
    expect(screen.getByRole('heading').textContent).toBe('Which database?')
  })

  test("a press on a choice's words picks it, as one on its mark does", () => {
    render(panel({ question: { ...choice, recommended: 'lite' } }))
    fireEvent.click(screen.getByText('What production runs'))
    expect(option(/Postgres/).getAttribute('aria-checked')).toBe('true')
  })

  test('the recommended option starts picked; picking a row sends nothing until Submit', async () => {
    answers({ ok: true, said: continuationPrompt('Which database?', 'SQLite') })
    render(panel())
    expect(option(/Postgres/).getAttribute('aria-checked')).toBe('true')
    fireEvent.click(option(/SQLite/))
    expect(option(/SQLite/).getAttribute('aria-checked')).toBe('true')
    expect(option(/Postgres/).getAttribute('aria-checked')).toBe('false')
    expect(host.call).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }))
    await waitFor(() => expect(host.call).toHaveBeenCalledWith(...sent({ picked: 'lite' })))
  })

  test('the question a session opens on has the focus on its picked option; one asked later leaves the focus where it is', () => {
    render(panel({ question: { ...choice, recommended: 'lite' }, focused: true }))
    expect(document.activeElement).toBe(option(/SQLite/))
    cleanup()
    render(panel())
    expect(document.activeElement).toBe(document.body)
  })

  test('the recommended option starts picked wherever it stands in the list', () => {
    render(panel({ question: { ...choice, recommended: 'lite' } }))
    expect(option(/SQLite/).getAttribute('aria-checked')).toBe('true')
    expect(option(/Postgres/).getAttribute('aria-checked')).toBe('false')
  })

  test('with no recommended option nothing starts picked, and Submit waits for a pick', () => {
    render(panel({ question: { ...choice, recommended: undefined as never } }))
    expect(screen.getAllByRole('radio').map(radio => radio.getAttribute('aria-checked'))).toEqual(['false', 'false', 'false'])
    expect(button('Submit').disabled).toBe(true)
  })

  test('while the answer goes its controls are off; once it is taken the panel goes and the chat is told the answer', async () => {
    let taken!: (result: { ok: true; output: unknown }) => void
    host.call.mockReturnValue(new Promise(resolve => (taken = resolve)))
    const onSaid = vi.fn()
    render(panel({ onSaid, active: true }))
    fireEvent.click(option(/SQLite/))
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }))
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Sending your answer…'))
    for (const name of ['Submit']) expect((screen.getByRole('button', { name }) as HTMLButtonElement).disabled).toBe(true)
    for (const name of [/Postgres/, /Other/]) expect((option(name) as HTMLButtonElement).disabled).toBe(true)
    // Its keys go with it: Ctrl+Enter pressed the moment it is gone, before anything else runs, does not send it again.
    const watch = new MutationObserver(() => {
      if (screen.queryByRole('region') !== null) return
      watch.disconnect()
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true }))
    })
    watch.observe(document.body, { childList: true, subtree: true })
    taken({ ok: true, output: { ok: true, said: continuationPrompt('Which database?', 'SQLite') } })
    await waitFor(() => expect(screen.queryByRole('region')).toBeNull())
    expect(onSaid).toHaveBeenCalledWith(continuationPrompt('Which database?', 'SQLite'))
    expect(host.call).toHaveBeenCalledTimes(1)
  })

  test('answered from the card by the keyboard, the message box has the focus once the answer is taken', async () => {
    answers({ ok: true, said: continuationPrompt('Which database?', 'SQLite') })
    const Box = () => <textarea aria-label="Message the agent" />
    render(
      <>
        {panel({ active: true, focusNext: () => screen.getByLabelText('Message the agent').focus() })}
        <Box />
      </>,
    )
    option(/SQLite/).focus()
    fireEvent.keyDown(option(/SQLite/), { key: 'Enter', ctrlKey: true })
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Which database?' })).toBeNull())
    expect(document.activeElement).toBe(screen.getByLabelText('Message the agent'))
  })

  test('answered while the focus is elsewhere, the focus stays where it is', async () => {
    answers({ ok: true, said: continuationPrompt('Which database?', 'Postgres') })
    const focusNext = vi.fn()
    render(
      <>
        {panel({ active: true, focusNext })}
        <button type="button">Elsewhere</button>
      </>,
    )
    screen.getByRole('button', { name: 'Elsewhere' }).focus()
    fireEvent.keyDown(window, { key: 'Enter', ctrlKey: true })
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Which database?' })).toBeNull())
    expect(focusNext).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Elsewhere' }))
  })

  test("a refused answer says why in OpenAgent's words, and the question stays answerable", async () => {
    answers({ ok: false, error: 'this project has no resume hook' })
    render(panel())
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('this project has no resume hook'))
    expect(screen.queryByRole('status')).toBeNull()
    expect((screen.getByRole('button', { name: 'Submit' }) as HTMLButtonElement).disabled).toBe(false)
  })

  test('refused, the keyboard is back in the field the answer was typed in', async () => {
    let answer = (_: unknown) => {}
    host.call.mockImplementation(() => new Promise(resolve => (answer = resolve as typeof answer)))
    render(panel({ active: true }))
    fireEvent.click(option(/Other/))
    const field = screen.getByLabelText('Your own answer') as HTMLInputElement
    fireEvent.change(field, { target: { value: 'DuckDB' } })
    field.focus()
    fireEvent.keyDown(field, { key: 'Enter' })
    await screen.findByRole('status')
    // A browser takes the keyboard off a field that is turned off; jsdom leaves it there.
    const elsewhere = document.body.appendChild(document.createElement('button'))
    elsewhere.focus()
    elsewhere.remove()
    expect(document.activeElement).toBe(document.body)
    await act(async () => answer({ ok: true, output: { ok: false, error: 'The session is not there.' } }))
    expect([document.activeElement, field.value]).toEqual([field, 'DuckDB'])
  })

  test('while OpenAgent is not answering, no answer is sent, by Submit or the keys, and the pick stays', async () => {
    render(<OpenAgentDown>{panel({ active: true })}</OpenAgentDown>)
    fireEvent.click(option(/SQLite/))
    expect((screen.getByRole('button', { name: 'Submit' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.keyDown(window, { key: 'Enter', ctrlKey: true })
    expect(host.call).not.toHaveBeenCalled()
    expect(option(/SQLite/).getAttribute('aria-checked')).toBe('true')
  })

  test('the number keys pick, and Ctrl+Enter submits, on the active question only', async () => {
    answers({ ok: true, said: continuationPrompt('Which database?', 'SQLite') })
    const { rerender } = render(panel())
    fireEvent.keyDown(window, { key: '2' })
    expect(option(/SQLite/).getAttribute('aria-checked')).toBe('false')
    rerender(panel({ active: true }))
    fireEvent.keyDown(window, { key: '2' })
    expect(option(/SQLite/).getAttribute('aria-checked')).toBe('true')
    fireEvent.keyDown(window, { key: '3' })
    expect(document.activeElement).toBe(screen.getByLabelText('Your own answer'))
    ;(document.activeElement as HTMLElement).blur()
    fireEvent.click(option(/SQLite/))
    fireEvent.keyDown(window, { key: 'Enter', ctrlKey: true })
    await waitFor(() => expect(host.call).toHaveBeenCalledWith(...sent({ picked: 'lite' })))
  })

  test('keys typed into another text field are not the question\'s', () => {
    render(
      <>
        <textarea aria-label="message box" />
        {panel({ active: true })}
      </>,
    )
    const box = screen.getByLabelText('message box')
    fireEvent.keyDown(box, { key: '2' })
    fireEvent.keyDown(box, { key: 'Enter', ctrlKey: true })
    expect(option(/SQLite/).getAttribute('aria-checked')).toBe('false')
    expect(host.call).not.toHaveBeenCalled()
  })

  test('a key the message box took is not the question\'s, though the box stops taking keys as it sends', () => {
    // As the message box does: Ctrl+Enter sends, and the box is off while the message goes.
    const sendFromBox = (e: KeyboardEvent<HTMLDivElement>) => {
      if (!(e.ctrlKey && e.key === 'Enter')) return
      e.preventDefault()
      e.currentTarget.contentEditable = 'false'
    }
    render(
      <>
        <div role="textbox" aria-label="message box" contentEditable onKeyDown={sendFromBox} />
        {panel({ active: true })}
      </>,
    )
    fireEvent.keyDown(screen.getByLabelText('message box'), { key: 'Enter', ctrlKey: true })
    expect(host.call).not.toHaveBeenCalled()
  })

  test('Submit\'s Ctrl+Enter is dimmed while the message box has that key, and keeps its place, so Submit stands still', () => {
    render(
      <>
        <textarea aria-label="message box" />
        {panel({ active: true })}
      </>,
    )
    const keys = screen.getByRole('button', { name: 'Submit' }).querySelector('kbd')!.parentElement!
    expect(keys.className.split(' ')).not.toContain('opacity-40')
    act(() => screen.getByLabelText('message box').focus())
    expect(keys.isConnected).toBe(true)
    expect(keys.className.split(' ')).toContain('opacity-40')
    act(() => screen.getByLabelText('message box').blur())
    expect(keys.className.split(' ')).not.toContain('opacity-40')
  })

  test('one pick is a radio group: ArrowDown picks the next choice and takes the focus there, "Other" included', async () => {
    render(panel())
    expect(screen.getByRole('radiogroup', { name: 'Which database?' })).toBeTruthy()
    option(/Postgres/).focus()
    fireEvent.keyDown(option(/Postgres/), { key: 'ArrowDown' })
    await waitFor(() => expect(document.activeElement).toBe(option(/SQLite/)))
    expect(option(/SQLite/).getAttribute('aria-checked')).toBe('true')
    expect(option(/Postgres/).getAttribute('aria-checked')).toBe('false')
    fireEvent.keyDown(option(/SQLite/), { key: 'ArrowDown' })
    await waitFor(() => expect(option(/Other/).getAttribute('aria-checked')).toBe('true'))
  })

  test('ArrowUp picks the previous choice and takes the focus there', async () => {
    render(panel({ question: { ...choice, recommended: 'lite' } }))
    option(/SQLite/).focus()
    fireEvent.keyDown(option(/SQLite/), { key: 'ArrowUp' })
    await waitFor(() => expect(document.activeElement).toBe(option(/Postgres/)))
    expect(option(/Postgres/).getAttribute('aria-checked')).toBe('true')
    expect(option(/SQLite/).getAttribute('aria-checked')).toBe('false')
  })

  test('the choices are one Tab stop, the picked one: Tab leaves the group; several picks are a stop each', () => {
    // Where Tab goes from an element: the next one the keyboard can reach, in the page's order.
    const afterTab = (from: Element) => {
      const stops = [...document.querySelectorAll<HTMLElement>('button, input, [tabindex]')].filter(e => e.tabIndex >= 0 && !(e as HTMLButtonElement).disabled && e.getAttribute('aria-hidden') !== 'true')
      return stops[stops.indexOf(from as HTMLElement) + 1]
    }
    const { unmount } = render(panel())
    expect(afterTab(option(/Postgres/))).toBe(screen.getByRole('button', { name: 'Submit' }))
    unmount()
    render(panel({ question: several }))
    expect(afterTab(screen.getByRole('checkbox', { name: 'Lint' }))).toBe(screen.getByRole('checkbox', { name: 'Tests' }))
  })

  test('"Other" picked opens its field with the keys in it, cannot be sent empty, and goes as the person\'s own answer', async () => {
    answers({ ok: true, said: continuationPrompt('Which database?', 'MySQL, we already pay for it') })
    const onSaid = vi.fn()
    render(panel({ onSaid }))
    fireEvent.click(option(/Other/))
    const other = screen.getByLabelText('Your own answer')
    expect(document.activeElement).toBe(other)
    expect(option(/Postgres/).getAttribute('aria-checked')).toBe('false')
    expect((screen.getByRole('button', { name: 'Submit' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(other, { target: { value: '  MySQL, we already pay for it  ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }))
    await waitFor(() => expect(host.call).toHaveBeenCalledWith(...sent({ words: 'MySQL, we already pay for it' })))
    await waitFor(() => expect(onSaid).toHaveBeenCalledWith(continuationPrompt('Which database?', 'MySQL, we already pay for it')))
    expect(screen.queryByRole('region')).toBeNull()
  })

  test('Enter in the "Other" row submits it', async () => {
    answers({ ok: true, said: continuationPrompt('Which database?', 'MySQL') })
    render(panel())
    fireEvent.click(option(/Other/))
    const other = screen.getByLabelText('Your own answer')
    fireEvent.change(other, { target: { value: 'MySQL' } })
    // The Enter that takes the word a Japanese or Chinese keyboard proposes is the keyboard's.
    fireEvent.keyDown(other, { key: 'Enter', isComposing: true })
    expect(host.call).not.toHaveBeenCalled()
    fireEvent.keyDown(other, { key: 'Enter' })
    await waitFor(() => expect(host.call).toHaveBeenCalledWith(...sent({ words: 'MySQL' })))
  })

  test('a call the dashboard could not make says why, and the question stays answerable', async () => {
    host.call.mockResolvedValue({ ok: false, error: 'the computer this session works on did not answer' })
    render(panel())
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('the computer this session works on did not answer'))
    expect((screen.getByRole('button', { name: 'Submit' }) as HTMLButtonElement).disabled).toBe(false)
  })

  test('a question with several answers: rows are checked on and off, starting from its defaults, and Submit sends the checked ones', async () => {
    answers({ ok: true, said: continuationPrompt('Which checks?', 'Tests') })
    render(panel({ question: several }))
    const box = (name: RegExp) => screen.getByRole('checkbox', { name })
    expect(box(/Lint/).getAttribute('aria-checked')).toBe('true')
    expect(box(/Tests/).getAttribute('aria-checked')).toBe('false')
    fireEvent.click(box(/Tests/))
    fireEvent.click(box(/Lint/))
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }))
    await waitFor(() => expect(host.call).toHaveBeenCalledWith(...sent({ picked: ['tests'] }, 'q2')))
  })

  test('several answers with words in "Other": the checked options and the words go together as one answer', async () => {
    answers({ ok: true, said: continuationPrompt('Which checks?', 'Lint, and the type check') })
    render(panel({ question: several }))
    fireEvent.click(screen.getByRole('checkbox', { name: /Other/ }))
    expect((screen.getByRole('button', { name: 'Submit' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Your own answer'), { target: { value: 'and the type check' } })
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }))
    await waitFor(() => expect(host.call).toHaveBeenCalledWith(...sent({ picked: ['lint'], words: 'and the type check' }, 'q2')))
  })

  describe('answered, the card stays as it was, to read only (#3223)', () => {
    const answered = (said: UiQuestionProps['answered'], question: UiQuestion = call) => render(panel({ question, answered: said, active: true }))
    const picked = () => [...screen.getAllByRole('radio'), ...screen.queryAllByRole('checkbox')].filter(mark => mark.getAttribute('aria-checked') === 'true').map(mark => document.getElementById(mark.getAttribute('aria-labelledby')!)!.textContent)

    test('what was picked is marked, and nothing can be pressed', () => {
      answered(['SQLite', 'Invited only', 'Lint, Tests, and the docs'])
      expect(picked()).toEqual(['SQLite', 'Invited only', 'Lint', 'Tests', 'Other'])
      expect(screen.getByText('and the docs')).toBeTruthy()
      expect([...screen.getAllByRole('radio'), ...screen.getAllByRole('checkbox')].every(mark => (mark as HTMLButtonElement).disabled)).toBe(true)
      expect(screen.queryByRole('button')).toBeNull()
      expect(screen.queryByRole('textbox')).toBeNull()
      fireEvent.click(screen.getByText('Postgres'))
      fireEvent.keyDown(window, { key: '1' })
      fireEvent.keyDown(window, { key: 'Enter', ctrlKey: true })
      expect(picked()).toContain('SQLite')
      expect(host.call).not.toHaveBeenCalled()
      // It waits for nobody: no region a person is sent to.
      expect(screen.queryByRole('region')).toBeNull()
    })

    test('a question left unanswered has nothing marked, not even what is recommended', () => {
      answered([undefined, 'Anyone', undefined])
      expect(picked()).toEqual(['Anyone'])
    })

    test('answered in the person\'s own words, "Other" is marked over them', () => {
      answered(['MySQL, we already pay for it'], choice)
      expect(picked()).toEqual(['Other'])
      expect(screen.getByText('MySQL, we already pay for it')).toBeTruthy()
    })

    test('a message sent instead: nothing is marked', () => {
      answered('message')
      expect(picked()).toEqual([])
    })
  })

  describe("with `send`, the pick goes through it and the module's own call is not made", () => {
    const usualCallsNotMade = () => expect(host.call).not.toHaveBeenCalled()

    test('a picked option', async () => {
      const send = vi.fn(async () => undefined)
      render(panel({ send }))
      fireEvent.click(option(/SQLite/))
      expect(send).not.toHaveBeenCalled()
      fireEvent.click(screen.getByRole('button', { name: 'Submit' }))
      await waitFor(() => expect(screen.queryByRole('region')).toBeNull())
      expect(send.mock.calls).toEqual([['lite']])
      usualCallsNotMade()
    })

    test('the checked options', async () => {
      const send = vi.fn(async () => undefined)
      render(panel({ question: several, send }))
      fireEvent.click(screen.getByRole('checkbox', { name: /Tests/ }))
      fireEvent.click(screen.getByRole('button', { name: 'Submit' }))
      await waitFor(() => expect(screen.queryByRole('region')).toBeNull())
      expect(send.mock.calls).toEqual([[['lint', 'tests']]])
      usualCallsNotMade()
    })

    test('only the options are offered: no "Other" row, which is there without `send`', () => {
      const { unmount } = render(panel({ send: vi.fn(), active: true }))
      expect(screen.getAllByRole('listitem')).toHaveLength(2)
      expect(screen.queryByRole('radio', { name: /Other/ })).toBeNull()
      expect(screen.getByRole('button', { name: 'Submit' })).toBeTruthy()
      // The key that would reach "Other" is no key of this panel.
      expect(fireEvent.keyDown(window, { key: '3' })).toBe(true)
      unmount()
      render(panel())
      expect(screen.getAllByRole('listitem')).toHaveLength(3)
      expect(option(/Other/)).toBeTruthy()
    })

    test('the key that submits is on the button, not written out under the options', () => {
      const { unmount } = render(panel({ active: true }))
      expect(screen.queryByText(/Number keys pick/)).toBeNull()
      expect(screen.getByRole('button', { name: /Submit/ }).textContent).toMatch(/^Submit(⌘|Ctrl)↵$/)
      unmount()
      // Not the question the keys answer: no key is promised on it.
      render(panel())
      expect(screen.getByRole('button', { name: 'Submit' }).textContent).toBe('Submit')
    })

    test('a send that fails says why, and the question stays answerable', async () => {
      const send = vi.fn(async () => {
        throw new Error('that session has no parked question')
      })
      render(panel({ send }))
      fireEvent.click(screen.getByRole('button', { name: 'Submit' }))
      await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('that session has no parked question'))
      expect(screen.queryByRole('status')).toBeNull()
      expect((screen.getByRole('button', { name: 'Submit' }) as HTMLButtonElement).disabled).toBe(false)
    })
  })
})
