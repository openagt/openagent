import { afterEach, describe, expect, test, vi } from 'vitest'
import type { ReactElement, ReactNode } from 'react'
import { act, cleanup, fireEvent, render as rendered, screen } from '@testing-library/react'
import { CallSession, Checkout, LiveRow, ModuleMessage, OpenChange, OpenFile, SessionCalls, Seconds, thoughtLine, ToolCalls } from './ToolCalls.js'
import { ModulesContext, mountedOf } from '@openagt/ui/module/testing'
import type { ToolStep } from '../lib/tool-calls.js'
import { updatePreferences } from '../../../../ui/dashboard/lib/preferences.js'
import { SAMPLE_CALLS } from '../../test-utils.js'
import type { UiCallProps, UiMessageProps } from '@openagt/sessions/parts'

// Every chat here is a session's on a coding agent that words its calls.
const render = (ui: ReactElement) => rendered(ui, { wrapper: ({ children }: { children: ReactNode }) => <SessionCalls.Provider value={SAMPLE_CALLS}>{children}</SessionCalls.Provider> })

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const bash = (detail: string): ToolStep => ({ type: 'action', label: 'Bash', detail })

describe('ToolCalls', () => {
  test("a lone read is its own line: the verb and the file's whole path, all grey, as T3 Code's", () => {
    render(<ToolCalls steps={[{ type: 'action', label: 'Read', detail: '/repo/AGENTS.md' }]} />)
    const line = screen.getByRole('button', { name: 'Read AGENTS.md' })
    expect(line.getAttribute('aria-expanded')).toBe('false')
    expect(line.parentElement!.textContent).toBe('Read /repo/AGENTS.md')
    expect(line.parentElement!.querySelector('.text-foreground')).toBeNull()
    expect(screen.queryByText(/1 file/)).toBeNull()
  })

  test("a read's row says a file of the session's checkout by its path in the project, one outside whole, its folders cut before its name", () => {
    const outside = '/home/someone/.claude/projects/a-very-long-folder-name/memory/MEMORY-of-the-session.md'
    render(
      <Checkout.Provider value="/home/me/shop/.branches/agent-1">
        <ToolCalls steps={[{ type: 'action', label: 'Read', detail: '/home/me/shop/.branches/agent-1/src/app.ts' }]} />
      </Checkout.Provider>,
    )
    expect(screen.getByRole('button', { name: 'Read app.ts' }).parentElement!.textContent).toBe('Read src/app.ts')
    cleanup()
    render(
      <Checkout.Provider value="/home/me/shop/.branches/agent-1">
        <ToolCalls steps={[{ type: 'action', label: 'Read', detail: outside }]} />
      </Checkout.Provider>,
    )
    const path = screen.getByTitle(outside)
    const [folders, name] = Array.from(path.children) as HTMLElement[]
    expect(folders!.textContent).toBe('/home/someone/.claude/projects/a-very-long-folder-name/memory/')
    expect(folders!.className).toContain('truncate')
    expect(name!.textContent).toBe('MEMORY-of-the-session.md')
    expect(path.querySelector('[aria-hidden] > .shrink-0')!.textContent).toBe('session.md')
  })

  test('a lone call opens to its detail whole, and folds again', () => {
    render(<ToolCalls steps={[{ type: 'action', label: 'Read', detail: '/repo/AGENTS.md' }]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Read AGENTS.md' }))
    expect(screen.getByText('/repo/AGENTS.md').tagName).toBe('PRE')
    fireEvent.click(screen.getByRole('button', { name: 'Read AGENTS.md' }))
    expect(screen.queryByText('/repo/AGENTS.md')).toBeNull()
  })

  test("a step being read stays open when the agent's next one joins it in a group", () => {
    const step = (id: string, detail: string): ToolStep => ({ type: 'action', label: 'Bash', detail, id, output: { text: `printed by ${detail}` } })
    const { rerender } = render(<ToolCalls steps={[step('t1', 'pnpm test')]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Ran pnpm test' }))
    rerender(<ToolCalls steps={[step('t1', 'pnpm test'), step('t2', 'pnpm build')]} />)
    expect(screen.getByRole('button', { name: 'Ran 2 commands' }).getAttribute('aria-expanded')).toBe('true')
    expect(screen.getAllByLabelText('Output').map(output => output.textContent)).toEqual(['printed by pnpm test'])
  })

  test('an opened command shows the command whole and, under it, what it printed', () => {
    render(<ToolCalls steps={[{ type: 'action', label: 'Bash', detail: 'pnpm test --run', whole: 'pnpm test\n  --run', id: 't1', output: { text: '12 passed' } }]} />)
    expect(screen.queryByLabelText('Output')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Ran pnpm test --run' }))
    expect(screen.getByLabelText('Command').textContent).toBe('pnpm test\n  --run')
    const output = screen.getByLabelText('Output')
    expect(output.textContent).toBe('12 passed')
    // It scrolls once it is tall, in the detail's own type, and breaks a line between words where it can.
    expect(output.className).toContain('max-h-80')
    expect(output.className).toContain('overflow-auto')
    expect(output.className).toContain('chat-detail')
    expect(output.className).toContain('[overflow-wrap:anywhere]')
    expect(output.className).not.toContain('break-all')
    expect(screen.queryByText(/Failed/)).toBeNull()
  })

  test('a file that was read opens to its path and its lines, numbered', () => {
    render(<ToolCalls steps={[{ type: 'action', label: 'Read', detail: '/repo/AGENTS.md', id: 't1', output: { text: '1\t# Agents\n2\n3\tRead the docs.\n4' } }]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Read AGENTS.md' }))
    expect(screen.getAllByTitle('/repo/AGENTS.md').some(line => line.textContent === '/repo/AGENTS.md')).toBe(true)
    expect(screen.queryByText('$')).toBeNull()
    const file = screen.getByLabelText('File')
    // The empty line after the file's last newline is none of its lines.
    expect(Array.from(file.children).map(line => [line.firstElementChild!.textContent, line.lastElementChild!.textContent])).toEqual([
      ['1', '# Agents'],
      ['2', ' '],
      ['3', 'Read the docs.'],
    ])
    expect(screen.queryByLabelText('Output')).toBeNull()
  })

  test("a read's text that is no file's lines shows as what the call gave back", () => {
    render(<ToolCalls steps={[{ type: 'action', label: 'Read', detail: '/repo/gone.md', id: 't1', output: { text: 'File does not exist.', failed: true } }]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Read gone.md, failed' }))
    expect(screen.getByLabelText('Detail').textContent).toBe('/repo/gone.md')
    expect(screen.getByLabelText('Output').textContent).toBe('File does not exist.')
  })

  test('a failed call has a red mark on its row and no word for it, as in T3 Code; the line that counts the steps says nothing of it', () => {
    render(<ToolCalls steps={[{ type: 'action', label: 'Read', detail: '/repo/README.md', id: 'r1', output: { text: '1\t# Hi' } }, { type: 'action', label: 'Read', detail: '/repo/index.html', id: 'r2', output: { text: 'File does not exist.', failed: true } }]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Read 2 files' }))
    const row = screen.getByRole('button', { name: 'Read index.html, failed' }).parentElement!
    expect(row.textContent).toBe('Read /repo/index.html')
    expect(row.querySelector('svg')!.getAttribute('class')!.split(' ')).toEqual(expect.arrayContaining(['text-danger', 'opacity-30']))
    expect(screen.getByRole('button', { name: 'Read README.md' }).parentElement!.querySelector('[class*="text-danger"]')).toBeNull()
  })

  test("a read's row opens the step; its path, inside, opens the file beside the chat by the path the agent named it by", () => {
    const opened: string[] = []
    render(
      <OpenFile.Provider value={path => opened.push(path)}>
        <ToolCalls steps={[bash('ls'), { type: 'action', label: 'Read', detail: '/repo/src/app.ts', id: 'r1', output: { text: '1\tlet a = 1' } }]} />
      </OpenFile.Provider>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Ran 1 command and read 1 file' }))
    // The row has no press of the file's own.
    expect(screen.queryByRole('button', { name: 'app.ts' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Read app.ts' }).parentElement!.firstElementChild!)
    expect(screen.getByRole('button', { name: 'Read app.ts' }).getAttribute('aria-expanded')).toBe('true')
    expect(opened).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: '/repo/src/app.ts' }))
    expect(opened).toEqual(['/repo/src/app.ts'])
  })

  test('without a pane that shows files, a file name is text', () => {
    render(<ToolCalls steps={[{ type: 'action', label: 'Read', detail: '/repo/src/app.ts', id: 'r1', output: { text: '1\tlet a = 1' } }]} />)
    expect(screen.queryByRole('button', { name: 'app.ts' })).toBeNull()
  })

  test('a call that failed says so in its name, and opened, its exit code when it has one, with no empty output box', () => {
    render(<ToolCalls steps={[{ type: 'action', label: 'Bash', detail: 'exit 3', output: { text: '', failed: true, exitCode: 3 } }]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Ran exit 3, failed' }))
    expect(screen.getByText('Exit code 3')).toBeTruthy()
    expect(screen.queryByLabelText('Output')).toBeNull()
    cleanup()
    render(<ToolCalls steps={[{ type: 'action', label: 'Bash', detail: 'pnpm lint', output: { text: 'boom', failed: true } }]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Ran pnpm lint, failed' }))
    expect(screen.queryByText('Failed')).toBeNull()
    expect(screen.getByLabelText('Output').textContent).toBe('boom')
  })

  test('a call with no detail opens when it gave something back', () => {
    render(<ToolCalls steps={[{ type: 'action', label: 'TodoWrite', output: { text: 'Todos updated' } }]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Updated todos' }))
    expect(screen.getByLabelText('Output').textContent).toBe('Todos updated')
    expect(screen.queryByLabelText('Detail')).toBeNull()
  })

  test('a call with no detail is a line that does not open', () => {
    render(<ToolCalls steps={[{ type: 'action', label: 'TodoWrite' }]} />)
    expect(screen.getByText('Updated todos')).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
  })

  test('several calls are one line counting them, folded', () => {
    render(<ToolCalls steps={[bash('pnpm build'), bash('pnpm test')]} />)
    expect(screen.getByRole('button', { name: 'Ran 2 commands' }).getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText('pnpm build')).toBeNull()
  })

  test('the line opens to a card with one line per call, in order, each opening further', () => {
    const { container } = render(<ToolCalls steps={[bash('pnpm build'), { type: 'action', label: 'Edit', detail: '/repo/src/app.ts' }]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Ran 1 command and changed 1 file' }))
    const box = screen.getByRole('group', { name: 'Steps' })
    expect(Array.from(box.querySelectorAll('[aria-expanded]')).map(b => b.parentElement!.textContent)).toEqual(['pnpm build', 'Editedapp.ts'])
    fireEvent.click(screen.getByRole('button', { name: 'Edited app.ts' }))
    expect(screen.getByText('/repo/src/app.ts')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Ran 1 command and changed 1 file' }))
    expect(screen.queryByRole('group', { name: 'Steps' })).toBeNull()
  })

  test('a line of several steps has no arrow to see, and says when its last step was taken only under the pointer', () => {
    render(<ToolCalls steps={[{ ...bash('pnpm build'), at: '2026-01-01T10:00:00.000Z' }, { ...bash('pnpm test'), at: '2026-01-01T10:05:00.000Z' }]} />)
    const button = screen.getByRole('button', { name: 'Ran 2 commands' })
    expect(button.querySelector('svg')).toBeNull()
    expect(button.className).toContain('w-0')
    const time = button.parentElement!.parentElement!.querySelector('.tabular-nums')!
    expect(time.textContent).toBe(new Date('2026-01-01T10:05:00.000Z').toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }))
    expect(time.className).toContain('hidden')
    expect(time.className).toContain('group-hover/status:inline')
    fireEvent.click(button)
    expect(time.className).toContain('hidden')
  })

  test('steps of several kinds have a hammer for their mark; steps of one kind, that kind\u2019s', () => {
    const { container } = render(<ToolCalls steps={[bash('ls'), { type: 'action', label: 'Read', detail: '/repo/a.md' }]} />)
    expect(container.querySelector('svg.lucide-hammer')).toBeTruthy()
    cleanup()
    const one = render(<ToolCalls steps={[bash('ls'), bash('pwd')]} />)
    expect(one.container.querySelector('svg.lucide-hammer')).toBeNull()
    expect(one.container.querySelector('svg.lucide-terminal')).toBeTruthy()
  })

  test('for a person who turned the thinking off in Settings, the panel is the steps it took', () => {
    act(() => void updatePreferences({ showThinking: false }))
    render(<ToolCalls steps={[{ type: 'thought', text: 'look at the docs first\nthen the code' }, bash('ls'), bash('pwd')]} />)
    expect(screen.queryByText(/Thought|look at the docs/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Ran 2 commands' }))
    expect(Array.from(screen.getByRole('group', { name: 'Steps' }).querySelectorAll('[aria-expanded]')).map(b => b.parentElement!.textContent)).toEqual(['ls', 'pwd'])
    expect(screen.queryByText(/look at the docs/)).toBeNull()
  })

  test('with the thinking off, a lone call with only thinking beside it is still its own line, not a panel of one', () => {
    act(() => void updatePreferences({ showThinking: false }))
    render(<ToolCalls steps={[{ type: 'thought', text: 'hm' }, bash('ls')]} />)
    // The thought is not drawn, so what is left is one call: it reads as that call, as a lone one does.
    expect(screen.getByRole('button', { name: 'Ran ls' })).toBeTruthy()
  })

  test('with the thinking off, thoughts with no call draw nothing', () => {
    act(() => void updatePreferences({ showThinking: false }))
    const { container } = render(<ToolCalls steps={[{ type: 'thought', text: 'hm' }]} />)
    expect(container.firstChild).toBeNull()
  })
})

describe('ToolCalls, for a person who asked to see the thinking', () => {
  const thinking = (on: boolean) => act(() => void updatePreferences({ showThinking: on }))
  afterEach(() => thinking(false))

  test('a thought is a step among the others of its run, where it was thought, as in T3 Code', () => {
    thinking(true)
    render(<ToolCalls steps={[bash('ls'), { type: 'thought', text: 'look at the docs first\nthen the code' }, bash('pwd')]} />)
    // The line counts the calls: a thought is none.
    fireEvent.click(screen.getByRole('button', { name: 'Ran 2 commands' }))
    expect(Array.from(screen.getByRole('group', { name: 'Steps' }).querySelectorAll('[aria-expanded]')).map(b => b.getAttribute('aria-label'))).toEqual(['Ran ls', 'Thought', 'Ran pwd'])
    expect(screen.getByText('look at the docs first')).toBeTruthy()
  })

  test('thoughts with no call are a row each, and a thought opens to all of it under the word "Thought"', () => {
    thinking(true)
    render(<ToolCalls steps={[{ type: 'thought', text: 'first idea\nand more of it' }, { type: 'thought', text: 'second idea' }]} />)
    const rows = screen.getAllByRole('button', { name: 'Thought' })
    expect(rows.map(row => row.textContent)).toEqual(['first idea', 'second idea'])
    expect(screen.queryByRole('group', { name: 'Steps' })).toBeNull()
    fireEvent.click(rows[0]!)
    expect(rows[0]!.textContent).toBe('Thought')
    expect(screen.getByText(/and more of it/)).toBeTruthy()
  })

  test('a call with a thought beside it is a line of steps, not that call alone', () => {
    thinking(true)
    render(<ToolCalls steps={[{ type: 'thought', text: 'hm' }, bash('ls')]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Ran 1 command' }))
    expect(screen.getByRole('group', { name: 'Steps' }).querySelectorAll('[aria-expanded]')).toHaveLength(2)
  })
})

describe('an opened call', () => {
  test('is plain, as in T3 Code: no box and no name of the tool, the command with a copy button, and what it printed under it in grey', () => {
    render(<ToolCalls steps={[{ type: 'action', label: 'Bash', detail: 'sleep 1 && ls', summary: 'List files', output: { text: 'README.md' } }]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Listed files' }))
    const command = screen.getByLabelText('Command')
    expect(command.textContent).toBe('sleep 1 && ls')
    expect(command.closest('.border')).toBeNull()
    expect(screen.queryByText('Bash')).toBeNull()
    expect(screen.getByRole('button', { name: 'Copy the command' })).toBeTruthy()
    const output = screen.getByLabelText('Output')
    expect(output.textContent).toBe('README.md')
    expect(output.className).toContain('text-muted-foreground')
    expect(output.className).not.toContain('border')
  })

  test('opened inside a box of steps it has no card of its own and does not name the tool', () => {
    render(<ToolCalls steps={[bash('ls'), { type: 'action', label: 'Bash', detail: 'pwd', summary: 'Print the folder', output: { text: '/repo' } }]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Ran 2 commands' }))
    fireEvent.click(screen.getByRole('button', { name: 'Printed the folder' }))
    const command = screen.getByLabelText('Command')
    expect(command.closest('.py-3')).toBeNull()
    expect(screen.queryByText('Bash')).toBeNull()
  })
})

describe('LiveRow, the chat\u2019s last row while the agent works', () => {
  test('with no step going on it says "Thinking", its mark a brain, a band of light passing over it', () => {
    const { container } = render(<LiveRow />)
    const status = screen.getByRole('status')
    expect(status.tagName).toBe('DIV')
    expect(status.textContent).toBe('ThinkingThinking')
    expect(container.querySelector('svg.lucide-brain')).toBeTruthy()
    // The row again in the page's own colour, seen where the light is, and not read twice.
    const lit = container.querySelector('.live-focus')!
    expect(lit.getAttribute('aria-hidden')).toBe('true')
    expect(lit.textContent).toBe('Thinking')
    expect(container.querySelector('.live-shine')).toBeNull()
    expect(container.querySelector('.dot-wave')).toBeNull()
  })

  test('a command going on is the command itself, as its row says it once it ran, light passing through its words', () => {
    const { container } = render(<LiveRow step={{ type: 'action', label: 'Bash', detail: 'cd /repo && FORCE_COLOR=0 pnpm test --run', summary: 'Run the tests' }} />)
    const status = screen.getByRole('status')
    expect(status.textContent).toBe('cd /repo && FORCE_COLOR=0 pnpm test --run')
    expect(screen.getByText('cd /repo && FORCE_COLOR=0 pnpm test --run').className).toContain('live-shine')
    // The agent's words for it are the pointer's.
    expect(status.getAttribute('title')).toBe('Running the tests')
    expect(container.querySelector('svg.lucide-terminal')).toBeTruthy()
    expect(container.querySelector('.live-focus')).toBeNull()
  })

  test('a command that writes a file inline says the agent\u2019s words for it; with none, "Running a command"', () => {
    render(<LiveRow step={{ type: 'action', label: 'Bash', detail: "cat > a.py <<'EOF'", summary: 'Write the script' }} />)
    expect(screen.getByRole('status').textContent).toBe('Writing the script')
    cleanup()
    render(<LiveRow step={{ type: 'action', label: 'Bash' }} />)
    expect(screen.getByRole('status').textContent).toBe('Running a command')
  })

  test('a read is its kind\u2019s words and the file; an edit is the file it changes', () => {
    const { container } = render(<LiveRow step={{ type: 'action', label: 'Read', detail: '/repo/AGENTS.md' }} />)
    expect(screen.getByRole('status').textContent).toBe('Read AGENTS.md')
    expect(container.querySelector('svg.lucide-eye')).toBeTruthy()
    cleanup()
    const edit = render(<LiveRow step={{ type: 'action', label: 'Edit', detail: '/repo/src/app.ts' }} />)
    expect(screen.getByRole('status').textContent).toBe('app.ts')
    expect(edit.container.querySelector('svg.lucide-square-pen')).toBeTruthy()
  })

  test('a thought, its newest step, is its first words, light passing through them; it opens to the whole thought', async () => {
    act(() => void updatePreferences({ showThinking: true }))
    const text = '**Checking the tools**\n\nGrep and Glob are not in the list, so I fall back to Bash.'
    const { container } = render(<LiveRow step={{ type: 'thought', text }} />)
    const status = screen.getByRole('status')
    expect(status.textContent).toBe('Checking the tools')
    expect(screen.getByText('Checking the tools').className).toContain('live-shine')
    expect(container.querySelector('svg.lucide-brain')).toBeTruthy()
    expect(screen.queryByText('Thinking')).toBeNull()
    fireEvent.click(status)
    expect(await screen.findByText(/Grep and Glob are not in the list/)).toBeTruthy()
  })

  test('for a person who hides the thoughts, a thought going on is "Thinking"', () => {
    act(() => void updatePreferences({ showThinking: false }))
    render(<LiveRow step={{ type: 'thought', text: 'I am checking the tools.' }} />)
    expect(screen.getByRole('status').textContent).toBe('ThinkingThinking')
    expect(screen.queryByText('I am checking the tools.')).toBeNull()
  })

  test('it opens to the step\u2019s detail, and what it has printed so far', () => {
    render(<LiveRow step={{ type: 'action', label: 'Bash', detail: 'pnpm test', output: { text: '3 passed' } }} />)
    const row = screen.getByRole('status')
    expect(row.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByLabelText('Command')).toBeNull()
    fireEvent.click(row)
    expect(row.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByLabelText('Command').textContent).toBe('pnpm test')
    expect(screen.getByLabelText('Output').textContent).toBe('3 passed')
  })

  test('given words of its own it says those: the session being set up', () => {
    render(<LiveRow label="Starting Claude Code" />)
    expect(screen.getByRole('status').textContent).toBe('Starting Claude CodeStarting Claude Code')
    expect(screen.queryByText('Thinking')).toBeNull()
  })

  test('it has no dots and counts no seconds', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-10-04T10:00:09.500Z'))
    const { container } = render(<LiveRow step={{ type: 'action', label: 'Bash', detail: 'pnpm test', at: '2026-10-04T10:00:00.000Z' }} />)
    expect(container.querySelector('.dot-wave')).toBeNull()
    expect(container.querySelector('.tabular-nums')).toBeNull()
  })
})

describe('thoughtLine', () => {
  test('is the heading a thought opens with in bold, else its first sentence, without the marks of its markdown', () => {
    expect(thoughtLine('**Planning the edit**\n\nI will change the second line.')).toBe('Planning the edit')
    expect(thoughtLine("I'm checking whether `Grep` is there. If not, I use Bash.")).toBe("I'm checking whether Grep is there.")
    expect(thoughtLine('See [the docs](https://example.com) first')).toBe('See the docs first')
    expect(thoughtLine('- one thing\n- another')).toBe('one thing another')
  })
})

// The files an edit changed, said by its coding agent on the call's output.
describe('ToolCalls, edits whose files are known', () => {
  const made = { path: '/ws/docs/DESCRIPTION.md', added: 11, removed: 0, created: true as const }
  const write: ToolStep = { type: 'action', label: 'Write', detail: made.path, id: 'w1', output: { text: 'ok', changed: [made] } }

  test("in a session's checkout, an opened edit says its file by its path in the project, and \"Open diff\" asks for that path", () => {
    const openChange = vi.fn()
    render(
      <Checkout.Provider value="/ws">
        <OpenChange.Provider value={openChange}>
          <ToolCalls steps={[write]} />
        </OpenChange.Provider>
      </Checkout.Provider>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Created DESCRIPTION.md' }))
    expect(screen.getByTitle('docs/DESCRIPTION.md')).toBeTruthy()
    expect(screen.queryByTitle(made.path)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Open diff' }))
    expect(openChange.mock.calls).toEqual([['docs/DESCRIPTION.md']])
  })

  test('a file outside the checkout keeps its whole path; a long one gives up its folders first and keeps its name whole', () => {
    const outside = { path: '/home/someone/notes/a-very-long-folder-name/and-another-one/PLAN-for-the-login-page.md', added: 3, removed: 0 }
    render(
      <Checkout.Provider value="/ws">
        <ToolCalls steps={[{ type: 'action', label: 'Write', detail: outside.path, id: 'w3', output: { text: 'ok', changed: [outside] } }]} />
      </Checkout.Provider>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Updated PLAN-for-the-login-page.md' }))
    const line = screen.getByTitle(outside.path)
    // The folders, cut first; then the name, its ending never cut.
    const [folders, name] = Array.from(line.children) as HTMLElement[]
    expect(folders!.textContent).toBe('/home/someone/notes/a-very-long-folder-name/and-another-one/')
    expect(folders!.className).toContain('truncate')
    expect(name!.textContent).toBe('PLAN-for-the-login-page.md')
    expect(line.querySelector('[aria-hidden] > .shrink-0')!.textContent).toBe('in-page.md')
  })

  test("a read in the session's checkout says its file by its path in the project, and still opens it by the path the agent named", () => {
    const opened: string[] = []
    render(
      <Checkout.Provider value="/ws">
        <OpenFile.Provider value={path => opened.push(path)}>
          <ToolCalls steps={[{ type: 'action', label: 'Read', detail: '/ws/src/app.ts', id: 'r1', output: { text: '1\tconst a = 1' } }]} />
        </OpenFile.Provider>
      </Checkout.Provider>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Read app.ts' }))
    fireEvent.click(screen.getByTitle('Open src/app.ts'))
    expect(opened).toEqual(['/ws/src/app.ts'])
  })

  test("the folded line counts the commands and the files changed, as T3 Code's does, with no size; the edit's own row names its file, and its size is inside", () => {
    render(<ToolCalls steps={[bash('a'), bash('b'), bash('c'), write]} />)
    const line = screen.getByRole('button', { name: 'Ran 3 commands and changed 1 file' }).parentElement!
    expect(line.textContent).toBe('Ran 3 commands and changed 1 file')
    expect(line.querySelector('.text-success')).toBeNull()
    fireEvent.click(line)
    const inside = screen.getByRole('button', { name: 'Created DESCRIPTION.md' }).parentElement!
    // The verb and the file's name, a gap apart.
    expect(inside.textContent).toBe('CreatedDESCRIPTION.md')
    expect(inside.querySelector('.text-success')).toBeNull()
  })

  test('a lone edit is its own line, naming its file, with no size; a click on the name opens the file', () => {
    const opened: string[] = []
    render(
      <OpenFile.Provider value={path => opened.push(path)}>
        <ToolCalls steps={[write]} />
      </OpenFile.Provider>,
    )
    const line = screen.getByRole('button', { name: 'Created DESCRIPTION.md' }).parentElement!
    expect(line.textContent).toBe('CreatedDESCRIPTION.md')
    fireEvent.click(screen.getByTitle(`Open ${made.path}`))
    expect(opened).toEqual([made.path])
    expect(screen.getByRole('button', { name: 'Created DESCRIPTION.md' }).getAttribute('aria-expanded')).toBe('false')
  })

  test('an opened edit lists each file by its path with its size, and "Open diff" opens the session\'s changes on its first file', () => {
    const openChange = vi.fn()
    const other = { path: '/ws/a.ts', added: 2, removed: 1 }
    const edits: ToolStep = { type: 'action', label: 'MultiEdit', detail: made.path, id: 'w2', output: { text: 'ok', changed: [made, other] } }
    render(
      <OpenChange.Provider value={openChange}>
        <ToolCalls steps={[edits]} />
      </OpenChange.Provider>,
    )
    const row = screen.getByRole('button', { expanded: false })
    expect(row.parentElement!.textContent).toBe('UpdatedDESCRIPTION.md, a.ts')
    fireEvent.click(row)
    const first = screen.getByTitle(made.path).parentElement!
    expect(first.querySelector('.text-success')!.textContent).toBe('+11')
    expect(first.querySelector('.text-success')!.className).toContain('bg-success/20')
    expect(screen.getByTitle(other.path).parentElement!.querySelector('.text-success')!.textContent).toBe('+2')
    // What the tool answered is not said: the files are.
    expect(screen.queryByLabelText('Output')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Open diff' }))
    expect(openChange.mock.calls).toEqual([[made.path]])
  })

  test('with no pane of changes to open, an opened edit has no "Open diff"', () => {
    render(<ToolCalls steps={[write]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Created DESCRIPTION.md' }))
    expect(screen.getByTitle(made.path)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Open diff' })).toBeNull()
  })

  test('an edit that failed still opens to what it was given and what it printed', () => {
    render(<ToolCalls steps={[{ type: 'action', label: 'Edit', detail: '/ws/a.ts', id: 'e9', output: { text: 'String to replace not found.', failed: true, changed: [{ path: '/ws/a.ts', added: 0, removed: 0 }] } }]} />)
    fireEvent.click(screen.getByRole('button', { expanded: false }))
    expect(screen.getByLabelText('Detail').textContent).toBe('/ws/a.ts')
    expect(screen.getByLabelText('Output').textContent).toBe('String to replace not found.')
    expect(screen.queryByRole('button', { name: 'Open diff' })).toBeNull()
  })

  test('an edit whose file its coding agent did not say is still an edit, with no size', () => {
    render(<ToolCalls steps={[bash('a'), { type: 'action', label: 'Edit', detail: '/ws/a.ts', id: 'e1', output: { text: 'ok' } }]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Ran 1 command and changed 1 file' }))
    expect(screen.getByRole('button', { name: 'Edited a.ts' }).parentElement!.querySelector('.text-success')).toBeNull()
  })
})

describe('Seconds, the count of a wait', () => {
  test('the first two seconds say nothing, then it counts', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-03T10:00:01.000Z'))
    const { container, rerender } = render(<Seconds since="2026-11-03T10:00:00.000Z" />)
    expect(container.textContent).toBe('')
    vi.setSystemTime(new Date('2026-11-03T10:00:02.500Z'))
    act(() => void vi.advanceTimersByTime(1000))
    rerender(<Seconds since="2026-11-03T10:00:00.000Z" />)
    expect(container.textContent).toBe('3s')
    vi.useRealTimers()
  })
})

describe('ToolCalls, a row of the opened steps', () => {
  const at = '2026-01-01T10:00:00.000Z'
  const step: ToolStep = { type: 'action', label: 'Bash', detail: 'pnpm build', summary: 'Build the packages', id: 'b1', at, output: { text: 'done' } }

  test('a command is the command itself, in the font of its row as in T3 Code; the row says when it was made only under the pointer', () => {
    render(<ToolCalls steps={[step, { ...step, id: 'b2', detail: 'pnpm test' }]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Ran 2 commands' }))
    const row = screen.getAllByRole('button', { name: 'Built the packages' })[0]!.parentElement!
    expect(row.querySelector('[title="Built the packages"]')!.textContent).toBe('pnpm build')
    expect(row.querySelector('code')).toBeNull()
    const time = row.querySelector('.tabular-nums')!
    expect(time.textContent).toBe(new Date(at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }))
    expect(time.className).toContain('hidden')
    expect(time.className).toContain('group-hover/step:inline')
    fireEvent.click(row)
    expect(row.querySelector('.tabular-nums')!.className).toContain('hidden')
  })
})

test('a command that writes a file inline keeps the words the agent gave it: its lines are no command to read', () => {
  render(<ToolCalls steps={[{ type: 'action', label: 'Bash', detail: "cat > fizz.py <<'EOF' def fizz(n): EOF", summary: 'Write the script', id: 'h1', output: { text: '' } }]} />)
  const row = screen.getByRole('button', { name: 'Wrote the script' }).parentElement!
  expect(row.querySelector('[title]')).toBeNull()
  expect(row.textContent).toBe('Wrote the script')
})

describe("a module's card under a row of steps (`chat.call`)", () => {
  const Card = ({ sessionId, working, calls }: UiCallProps) => <p>{`${sessionId} ${working ? 'working' : 'idle'}: ${calls.map(call => `${call.at.slice(17, 19)}-${call.ended.slice(17, 19)}`).join(' | ')}`}</p>
  const modules = mountedOf({ views: { 'chat.call': [{ place: 'chat.call', id: 'designs', View: Card, package: '@openagt/designs', projects: ['p1'] }] } })
  const second = (n: number) => `2026-12-13T10:00:${String(n).padStart(2, '0')}.000Z`
  const steps: ToolStep[] = [
    // A long command, which comes cut: what it ran is not read off it.
    { type: 'action', label: 'Bash', detail: 'designs list | head -20 && mkdir -p /tmp/bike-design && cat > /tmp/bike-design/design.json <<…', at: second(10), output: { text: '', held: true, at: second(15) } },
    { type: 'action', label: 'Read', detail: '/repo/2026-12-11_a/a.html', at: second(16), output: { text: '', at: second(17) } },
    { type: 'action', label: 'Bash', detail: 'cd x && false', at: second(20), output: { text: 'no', failed: true, at: second(25) } },
    // Going on still: it gave nothing back yet.
    { type: 'action', label: 'Bash', detail: 'sleep 60', at: second(30) },
  ]

  test('is drawn under the row, given the session and when each step of the row that gave back ran', () => {
    render(
      <ModulesContext.Provider value={modules}>
        <CallSession.Provider value={{ projectId: 'p1', sessionId: 'session-1', working: true }}>
          <ToolCalls steps={steps} />
        </CallSession.Provider>
      </ModulesContext.Provider>,
    )
    expect(screen.getByText('session-1 working: 10-15 | 16-17 | 20-25')).toBeTruthy()
  })

  test("is not drawn outside a session's chat, nor under a row no step of which gave back", () => {
    render(
      <ModulesContext.Provider value={modules}>
        <ToolCalls steps={steps} />
      </ModulesContext.Provider>,
    )
    expect(screen.queryByText(/session-1/)).toBeNull()
    cleanup()
    render(
      <ModulesContext.Provider value={modules}>
        <CallSession.Provider value={{ projectId: 'p1', sessionId: 'session-1', working: false }}>
          <ToolCalls steps={[bash('ls designs'), bash('designs put x')]} />
        </CallSession.Provider>
      </ModulesContext.Provider>,
    )
    expect(screen.queryByText(/session-1/)).toBeNull()
  })
})

describe("a message a module sent for the person, drawn the module's way (`chat.message`)", () => {
  const Row = ({ sessionId, text, at }: UiMessageProps) => <p>{`${sessionId} asked in a design: ${text.split('\n')[2]} (${at ?? 'no time'})`}</p>
  const sent = (text: string) => {
    if (text === 'broken') throw new Error('the module fails to say')
    return text.startsWith('Ana commented on the design')
  }
  const modules = mountedOf({ views: { 'chat.message': [{ place: 'chat.message', id: 'designs', sent, View: Row, package: '@openagt/designs', projects: ['p1'] }] } })
  const message = (text: string, projectId = 'p1', at?: string) => (
    <ModulesContext.Provider value={modules}>
      <CallSession.Provider value={{ projectId, sessionId: 'session-1', working: false }}>
        <ModuleMessage text={text} at={at}>
          <p>as every message: {text}</p>
        </ModuleMessage>
      </CallSession.Provider>
    </ModulesContext.Provider>
  )

  test('a message the module says is its own is drawn by it, in place of the message as sent, given the session, the text and when', () => {
    render(message('Ana commented on the design "Cart" (2026-12-11_cart):\n\n> Bolder\n\nBoard: A', 'p1', '2026-12-12T10:00:00.000Z'))
    expect(screen.getByText('session-1 asked in a design: > Bolder (2026-12-12T10:00:00.000Z)')).toBeTruthy()
    expect(screen.queryByText(/as every message/)).toBeNull()
  })

  test('any other message is drawn as every message is: one not the module\'s, one in a project the module is not on, one it fails on, and one outside a session', () => {
    render(message('Make the cart page'))
    expect(screen.getByText('as every message: Make the cart page')).toBeTruthy()
    cleanup()
    render(message('Ana commented on the design "Cart" (2026-12-11_cart):', 'p2'))
    expect(screen.getByText(/as every message: Ana commented/)).toBeTruthy()
    cleanup()
    render(message('broken'))
    expect(screen.getByText('as every message: broken')).toBeTruthy()
    cleanup()
    render(
      <ModulesContext.Provider value={modules}>
        <ModuleMessage text="Ana commented on the design">
          <p>no session known</p>
        </ModuleMessage>
      </ModulesContext.Provider>,
    )
    expect(screen.getByText('no session known')).toBeTruthy()
  })
})
