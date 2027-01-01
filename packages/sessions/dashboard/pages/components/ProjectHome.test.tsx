import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import { SESSIONS_ID } from '../../../../ui/src/project-address.js'

// The project has a document, and the page must still show none: the documents are the side
// panel's "Docs" tab. The read is stubbed to prove the page does not even ask for them.
const docs = vi.hoisted(() => vi.fn())
vi.mock('../../parts/server.js', () => ({ projectSessions: { docs } }))

// The sections are tested on their own; here they are stand-ins.
vi.mock('./NewSessionBar.js', () => ({ NewSessionBar: () => <h1>New agent session</h1> }))
const says = vi.hoisted(() => ({ errors: true, items: true }))
vi.mock('../../../../ui/dashboard/components/ProjectErrorLines.js', () => ({ ProjectErrorLines: () => (says.errors ? <p>what holds p1 back</p> : null) }))
// The form says what would stop a session in the box's notes, where the page lays them (`BoxNotes`), else right above its box.
vi.mock('./StartSessionForm.js', async () => {
  const { useContext } = await import('react')
  const { createPortal } = await import('react-dom')
  const { BoxNotes } = await import('../../../../ui/dashboard/components/ComposerFrame.js')
  const note = <p role="alert">OpenAgent has no GitHub account</p>
  return {
    StartSessionForm: () => {
      const notes = useContext(BoxNotes)
      return (
        <div>
          start form{notes ? createPortal(note, notes) : <div data-testid="over-the-box">{note}</div>}
        </div>
      )
    },
  }
})
vi.mock('../../../../ui/dashboard/components/Attention.js', () => ({ ProjectItemsLine: ({ projectId }: { projectId: string }) => (says.items ? <div>what {projectId} needs</div> : null) }))
const screenSize = vi.hoisted(() => ({ phone: false }))
vi.mock('../../../../ui/dashboard/lib/use-mobile.js', async original => ({ ...(await original<typeof import('../../../../ui/dashboard/lib/use-mobile.js')>()), useIsMobile: () => screenSize.phone }))

const { ProjectHome } = await import('./ProjectHome.js')
const { LauncherShape } = await import('../../../../ui/dashboard/components/LauncherFrame.js')

const page = (over: Partial<Parameters<typeof ProjectHome>[0]> = {}) => (
  <ProjectHome projectId="p1" projectName="shop" files={[]} context={new Set()} addContext={() => {}} removeContext={() => {}} toggleContext={() => {}} projects={[]} onPickProject={() => {}} {...over} />
)
const middle = () => screen.getByTestId('home-middle')
const classes = (el: Element) => el.className.split(' ')

beforeEach(() => {
  docs.mockReset().mockResolvedValue([{ name: 'PLAN.md', content: '# the plan' }])
  says.errors = true
  says.items = true
  screenSize.phone = false
})

afterEach(cleanup)

describe('ProjectHome', () => {
  test('under its top bar the page is its question, the box and what the project needs, and nothing else: no list of what waits, no Docs (his pick)', async () => {
    render(page())
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    // The bar names the page; the question, under it, is the page's own heading.
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('New agent session')
    const question = screen.getByRole('heading', { level: 2 })
    expect(question.textContent).toBe('What should we build in shop?')
    const form = screen.getByText('start form')
    expect(question.compareDocumentPosition(form) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(middle().contains(question) && middle().contains(form)).toBe(true)
    // What waits on the person is the sidebar's and the Overview's.
    expect(screen.queryByRole('region', { name: 'Waiting on human' })).toBeNull()
    expect(screen.queryByText(/Waiting on human/)).toBeNull()
    expect(screen.queryByRole('region', { name: 'Docs' })).toBeNull()
    expect(screen.queryByRole('heading', { name: 'Docs' })).toBeNull()
    expect(screen.queryByText('PLAN.md')).toBeNull()
    expect(docs).not.toHaveBeenCalled()
  })

  test('the question names the project by its name, by its id until the name is read; with no project it asks what to work on', () => {
    render(page({ projectName: undefined }))
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('What should we build in p1?')
    cleanup()
    render(page({ projectId: SESSIONS_ID, projectName: undefined }))
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('What should we work on?')
  })

  test('from 768px up the question, the box and the notices are one group in the middle, a little above the centre, and a group taller than the page scrolls from its top', () => {
    render(page())
    // Auto margins centre it and never push its top out of reach, as centring the row would.
    expect(classes(middle())).toEqual(expect.arrayContaining(['my-auto', 'pt-6', 'pb-[14vh]', 'shrink-0']))
    expect(classes(middle().parentElement!)).toEqual(expect.arrayContaining(['flex', 'flex-col', 'overflow-y-auto', 'min-h-0', 'flex-1']))
    expect(classes(screen.getByRole('heading', { level: 2 }))).toEqual(expect.arrayContaining(['text-center', 'text-2xl', 'text-balance']))
    // Its room: 16 here and the form's own 8 down to the box, which the question stands 24 over.
    expect(classes(screen.getByTestId('home-question').parentElement!)).toEqual(expect.arrayContaining(['relative', 'mb-4', 'min-h-8']))
    expect(classes(screen.getByTestId('home-question'))).toEqual(expect.arrayContaining(['absolute', '-bottom-6']))
    expect(classes(screen.getByRole('heading', { level: 2 }))).toContain('mb-6')
  })

  test("from 768px up what would stop a session stands between the question and the box, in one stack with the question, which it lifts and never covers", () => {
    render(page())
    const question = screen.getByRole('heading', { level: 2 })
    const note = screen.getByRole('alert')
    const stack = screen.getByTestId('home-question')
    // The question first, then the note, standing on the box: the note is no longer laid over the question.
    expect(stack.contains(question) && stack.contains(note)).toBe(true)
    expect(question.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(note.compareDocumentPosition(screen.getByText('start form')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.queryByTestId('over-the-box')).toBeNull()
  })

  test('on a phone the box is at the bottom, and the question in the middle of the room over it', () => {
    screenSize.phone = true
    render(page())
    expect(classes(middle())).toContain('flex-1')
    expect(classes(middle())).not.toContain('my-auto')
    const question = screen.getByRole('heading', { level: 2 })
    expect(classes(question)).toContain('text-xl')
    expect(classes(question.parentElement!)).toEqual(expect.arrayContaining(['flex-1', 'justify-center']))
    expect(classes(screen.getByText('start form').parentElement!)).toContain('shrink-0')
    // The notes are the form's own, right above its box, below the middle of the room the question is in.
    expect(screen.getByTestId('over-the-box').contains(screen.getByRole('alert'))).toBe(true)
    expect(screen.queryByTestId('home-question')).toBeNull()
  })

  test('what the project needs is said under the box, on its edges: what holds its agents back first, then what a press fixes; with nothing to say no room is kept', () => {
    render(page())
    const notices = screen.getByTestId('home-notices')
    expect(screen.getByText('start form').compareDocumentPosition(notices) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect([...notices.children].map(each => each.textContent)).toEqual(['what holds p1 back', 'what p1 needs'])
    expect(classes(notices)).toEqual(expect.arrayContaining(['max-w-3xl', '-mt-1', 'gap-2', 'empty:hidden']))
    cleanup()
    says.errors = false
    says.items = false
    render(page())
    expect(screen.getByTestId('home-notices').childNodes).toHaveLength(0)
  })

  test("while the projects are read, the page's shape keeps the question's room over the box's shape, so the box does not step down when the question comes", () => {
    render(<LauncherShape />)
    expect(screen.queryByRole('heading', { level: 2 })).toBeNull()
    expect(classes(middle().querySelector('.max-w-3xl')!)).toEqual(expect.arrayContaining(['min-h-8', 'mb-4']))
    expect(classes(middle())).toContain('my-auto')
  })
})
