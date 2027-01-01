import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { useRef, useState } from 'react'
import { forgetRemembered, type ModuleCallResult } from '@openagt/ui/module'
import { fakeHost, renderWithHost } from '@openagt/ui/module/testing'
import type { Account, Outcome } from '../src/server.js'
import { domToCanvas } from 'modern-screenshot'
import { OWN, type Draw } from './capture.js'
import reportBug from './index.js'
import { ReportBugPress } from './ReportBugPress.js'
import { canShare, captureScreen, share } from './share.js'
import { canvasOf, drawn, drawnBy, fakeCanvases, FakeRecorder, fakeStream } from './testing.js'

// The press as the rail holds it: its view mounted all along, open or not.
vi.mock('modern-screenshot', () => ({ domToCanvas: vi.fn() }))
// The browser's share prompt, which a test answers: jsdom has none, and its address is not a secure one.
vi.mock('./share.js', async original => ({ ...(await original<typeof import('./share.js')>()), canShare: vi.fn(), captureScreen: vi.fn(), share: vi.fn() }))
const draw = vi.mocked(domToCanvas as unknown as Draw)

/** The rail's part: a press that opens the view and closes it, the view mounted either way. */
function Rail() {
  const [open, setOpen] = useState(false)
  const opener = useRef<HTMLButtonElement>(null)
  return (
    <nav aria-label="Projects">
      <button ref={opener} type="button" aria-label="Report a bug" onClick={() => setOpen(was => !was)} />
      <ReportBugPress open={open} onClose={() => setOpen(false)} opener={opener} />
    </nav>
  )
}

// The package's server part as a test answers it: the account, and what a Post gives.
const POSTED: Outcome = { state: 'posted', url: 'https://github.com/openagt/openagent/issues/2791', number: 2791, as: 'suleimansh' }
let account: Account
let outcome: Outcome
/** What a report's first call waits on, in a test that holds a Post under way. */
let held: Promise<void> | undefined
const callComputer = vi.fn(async (name: string, input: object): Promise<ModuleCallResult> => {
  if (name === 'account') return { ok: true, output: account }
  if (name === 'begin') {
    await held
    return { ok: true, output: { post: 'report-1' } }
  }
  if (name === 'stage') return { ok: true, output: { file: (input as { file?: string }).file ?? `picture-${callComputer.mock.calls.filter(([called]) => called === 'stage').length}.png` } }
  if (name === 'post') return { ok: true, output: outcome }
  return { ok: false, error: `not in this test: ${name}` }
})
const called = (name: string) => callComputer.mock.calls.filter(([each]) => each === name).map(([, input]) => input)

let host: ReturnType<typeof fakeHost>
const mount = () => renderWithHost(<Rail />, (host = fakeHost('@openagt/report-bug', { callComputer })))
const press = () => screen.getByRole('button', { name: 'Report a bug' })
const panel = () => screen.getByRole('dialog', { name: 'Report a bug' })
const attached = () => within(panel()).queryAllByRole('listitem').map(item => item.textContent)
const pictures = () => [...panel().querySelectorAll('img')].map(img => img.getAttribute('src'))
const pick = async (way: string) => {
  fireEvent.click(within(panel()).getByRole('button', { name: 'Capture' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: new RegExp(`^${way}`) }))
}
const editor = () => screen.findByRole('alertdialog', { name: 'Draw on the picture' })
/** Take a picture of the page and attach it as it is. */
const capture = async (way: 'Page') => {
  await pick(way)
  fireEvent.click(within(await editor()).getByRole('button', { name: 'Attach to the report' }))
}

beforeEach(() => {
  account = { login: 'suleimansh', version: '0.1.14' }
  outcome = POSTED
  held = undefined
  callComputer.mockClear()
  vi.mocked(canShare).mockReturnValue(false)
  vi.mocked(captureScreen).mockReset()
  vi.mocked(share).mockReset()
  vi.stubGlobal('MediaRecorder', FakeRecorder)
  forgetRemembered()
  window.history.replaceState(null, '', '/shop/designs')
  fakeCanvases()
  draw.mockReset()
  draw.mockImplementation(async () => canvasOf(1024, 768))
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

test('the module adds one press on the rail, a bug named "Report a bug"', () => {
  const views = reportBug.hooks['ui.view'] ?? []
  expect(views.map(view => `${view.place} ${view.id}`)).toEqual(['rail.press report-bug'])
  expect(views[0]?.place === 'rail.press' && views[0].label).toBe('Report a bug')
})

test('pressed, the panel opens with the keyboard in its title; its X and Esc close it and give the keyboard back to the press', () => {
  mount()
  expect(screen.queryByRole('dialog')).toBeNull()
  fireEvent.click(press())
  expect(panel().textContent).toContain('to openagt/openagent')
  expect(document.activeElement).toBe(within(panel()).getByRole('textbox', { name: 'Title' }))
  fireEvent.click(within(panel()).getByRole('button', { name: 'Close' }))
  expect([screen.queryByRole('dialog'), document.activeElement]).toEqual([null, press()])
  fireEvent.click(press())
  fireEvent.keyDown(within(panel()).getByRole('textbox', { name: 'What is wrong' }), { key: 'Escape' })
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('the draft outlasts a close: the title, the text and what was captured', async () => {
  mount()
  fireEvent.click(press())
  fireEvent.change(within(panel()).getByRole('textbox', { name: 'Title' }), { target: { value: 'The Designs tab is empty' } })
  fireEvent.change(within(panel()).getByRole('textbox', { name: 'What is wrong' }), { target: { value: 'It says no design.' } })
  await capture('Page')
  await waitFor(() => expect(attached()).toEqual(['Page']))
  fireEvent.click(within(panel()).getByRole('button', { name: 'Close' }))
  fireEvent.click(press())
  expect(within(panel()).getByRole<HTMLInputElement>('textbox', { name: 'Title' }).value).toBe('The Designs tab is empty')
  expect(within(panel()).getByRole<HTMLTextAreaElement>('textbox', { name: 'What is wrong' }).value).toBe('It says no design.')
  expect(attached()).toEqual(['Page'])
})

test('Page takes the page at once, without the panel in it, and opens it in the editor; a report holds any number of pictures, each removable', async () => {
  mount()
  fireEvent.click(press())
  expect(panel().textContent).toContain('Optional: attach a picture or a video')
  await pick('Page')
  // The picture opens in the editor first, and is attached from there.
  expect((await editor()).textContent).toContain('Page1024 × 768')
  expect(screen.queryByRole('dialog', { name: 'Report a bug' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Attach to the report' }))
  await waitFor(() => expect(attached()).toEqual(['Page']))
  expect(draw.mock.calls[0]![1].filter!(panel())).toBe(false)
  expect(panel().hasAttribute(OWN)).toBe(true)
  await capture('Page')
  await waitFor(() => expect(attached()).toEqual(['Page', 'Page']))
  expect(pictures()).toEqual(['blob:picture-1', 'blob:picture-2'])
  fireEvent.click(within(panel()).getByRole('button', { name: 'Remove picture 1, Page' }))
  expect(pictures()).toEqual(['blob:picture-2'])
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:picture-1')
})

test('the panel says "Taking the picture…", and the browser shows it, before the page is drawn: the page holds still while it is', async () => {
  const frames: FrameRequestCallback[] = []
  vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) => frames.push(frame))
  mount()
  fireEvent.click(press())
  await pick('Page')
  expect(within(panel()).getByRole('status').textContent).toBe('Taking the picture…')
  await new Promise(resolve => setTimeout(resolve, 20))
  expect(draw).not.toHaveBeenCalled()
  // The browser shows the frame it holds, and the page is drawn after it.
  act(() => frames.forEach(frame => frame(performance.now())))
  await waitFor(() => expect(draw).toHaveBeenCalledTimes(1))
  expect((await editor()).textContent).toContain('Page1024 × 768')
})

test('Area: the panel steps out of the way for the picker; the area taken is attached, and Esc goes back with nothing taken', async () => {
  mount()
  fireEvent.click(press())
  await pick('Area')
  const picker = await screen.findByRole('dialog', { name: 'Capture an area' })
  expect(screen.queryByRole('dialog', { name: 'Report a bug' })).toBeNull()
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(attached()).toEqual([])
  expect(draw).not.toHaveBeenCalled()

  await pick('Area')
  const again = await screen.findByRole('dialog', { name: 'Capture an area' })
  expect(again).not.toBe(picker)
  const dragOut = (on: HTMLElement) => {
    fireEvent.pointerDown(on, { button: 0, clientX: 100, clientY: 50 })
    fireEvent.pointerMove(on, { clientX: 500, clientY: 350 })
    fireEvent.pointerUp(on)
    fireEvent.keyDown(window, { key: 'Enter' })
  }
  dragOut(again)
  expect((await editor()).textContent).toContain('Area400 × 300')
  expect(screen.queryByRole('dialog', { name: 'Capture an area' })).toBeNull()

  // "Take it again" goes back to the bar, with nothing attached; the next one is attached.
  fireEvent.click(screen.getByRole('button', { name: 'Take it again' }))
  dragOut(await screen.findByRole('dialog', { name: 'Capture an area' }))
  fireEvent.click(within(await editor()).getByRole('button', { name: 'Attach to the report' }))
  await waitFor(() => expect(attached()).toEqual(['Area']))
  expect(draw).toHaveBeenCalledTimes(2)
})

test('what is drawn on the picture is in the PNG attached, and the picture taken is not changed', async () => {
  const taken = canvasOf(1024, 768)
  draw.mockResolvedValue(taken)
  mount()
  fireEvent.click(press())
  await pick('Page')
  const picture = within(await editor()).getByLabelText('The picture')
  fireEvent.pointerDown(picture, { button: 0, clientX: 20, clientY: 30 })
  fireEvent.pointerMove(picture, { clientX: 120, clientY: 90 })
  fireEvent.pointerUp(picture)
  drawn.length = 0
  fireEvent.click(screen.getByRole('button', { name: 'Attach to the report' }))
  await waitFor(() => expect(attached()).toEqual(['Page']))
  expect(drawnBy('drawImage', 'roundRect')).toEqual([
    ['drawImage', taken, 0, 0],
    ['roundRect', 20, 30, 100, 60, 6],
  ])
})

test('a picture that cannot be taken is said in the panel, and the draft stays', async () => {
  draw.mockRejectedValue(new Error('the page is too large'))
  mount()
  fireEvent.click(press())
  fireEvent.change(within(panel()).getByRole('textbox', { name: 'Title' }), { target: { value: 'Kept' } })
  await pick('Page')
  expect((await within(panel()).findByRole('alert')).textContent).toBe('Could not take the picture: the page is too large')
  expect(within(panel()).getByRole<HTMLInputElement>('textbox', { name: 'Title' }).value).toBe('Kept')
})

const write = (title: string, text = '') => {
  fireEvent.change(within(panel()).getByRole('textbox', { name: 'Title' }), { target: { value: title } })
  fireEvent.change(within(panel()).getByRole('textbox', { name: 'What is wrong' }), { target: { value: text } })
}
const postButton = () => within(panel()).getByRole<HTMLButtonElement>('button', { name: 'Post' })

test('the panel says which account the report goes out as, that it is public, and what is added to the text; Post waits for a title', async () => {
  mount()
  fireEvent.click(press())
  await waitFor(() => expect(panel().textContent).toContain('Posts publicly as @suleimansh'))
  expect(panel().textContent).toMatch(/Added to the text: Page \/shop\/designs · OpenAgent 0\.1\.14 · .+ · \d+×\d+/)
  expect(postButton().disabled).toBe(true)
  write('The Designs tab is empty')
  expect(postButton().disabled).toBe(false)
  write('   ')
  expect(postButton().disabled).toBe(true)
})

test('posted as an account that is not theirs, the panel says the text will name them', async () => {
  account = { login: 'suleimansh-agent', reporter: { name: 'Suleiman Shahbari' }, version: '0.1.14' }
  mount()
  fireEvent.click(press())
  await waitFor(() => expect(panel().textContent).toContain('Posts publicly as @suleimansh-agent, naming you as the reporter'))
})

test('with no GitHub account in OpenAgent, Post is off and the panel says where one is added', async () => {
  account = { version: '0.1.14' }
  mount()
  fireEvent.click(press())
  const accounts = await within(panel()).findByRole('link', { name: 'Settings › Accounts' })
  expect(panel().textContent).toContain('OpenAgent has no GitHub account to post as: add one in Settings › Accounts.')
  write('The Designs tab is empty')
  expect(postButton().disabled).toBe(true)
  expect(accounts.getAttribute('href')).toBe('/settings/accounts')
  fireEvent.click(accounts)
  expect(host.openSettings).toHaveBeenCalledWith('accounts')
})

test('Post sends each picture, then the report as the panel showed it; the panel then says the issue, with its link, and the draft is cleared', async () => {
  mount()
  fireEvent.click(press())
  write('The Designs tab is empty', 'It says no design.')
  await capture('Page')
  await waitFor(() => expect(attached()).toEqual(['Page']))
  await waitFor(() => expect(postButton().disabled).toBe(false))
  fireEvent.click(postButton())
  expect((await within(panel()).findByRole('status')).textContent).toBe('Posted as #2791')
  expect(panel().textContent).toContain('The Designs tab is empty, with a picture.')
  expect(within(panel()).getByRole('link', { name: 'Open on GitHub' }).getAttribute('href')).toBe('https://github.com/openagt/openagent/issues/2791')
  expect(called('stage')).toEqual([{ post: 'report-1', type: 'image/png', data: btoa('png 1024x768') }])
  expect(called('post')).toEqual([{ post: 'report-1', title: 'The Designs tab is empty', text: 'It says no design.', page: '/shop/designs', browser: expect.any(String), window: `${window.innerWidth}×${window.innerHeight}`, alts: ['Page'] }])
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:picture-1')

  fireEvent.click(within(panel()).getByRole('button', { name: 'Report another bug' }))
  expect(within(panel()).getByRole<HTMLInputElement>('textbox', { name: 'Title' }).value).toBe('')
  expect(attached()).toEqual([])
})

test('a second press of Post while the first one runs sends nothing more: one report is posted', async () => {
  let release!: () => void
  held = new Promise<void>(resolve => (release = resolve))
  mount()
  fireEvent.click(press())
  write('The Designs tab is empty')
  await waitFor(() => expect(postButton().disabled).toBe(false))
  fireEvent.click(postButton())
  const posting = await within(panel()).findByRole('button', { name: 'Posting…' })
  expect(posting.getAttribute('aria-busy')).toBe('true')
  fireEvent.click(posting)
  fireEvent.click(posting)
  release()
  expect((await within(panel()).findByRole('status')).textContent).toBe('Posted as #2791')
  expect([called('begin').length, called('post').length]).toEqual([1, 1])
})

test('a report that was posted is not there when the panel opens again: a new one is', async () => {
  mount()
  fireEvent.click(press())
  write('The Designs tab is empty')
  await waitFor(() => expect(postButton().disabled).toBe(false))
  fireEvent.click(postButton())
  expect(await within(panel()).findByText('The Designs tab is empty.')).toBeTruthy()
  fireEvent.click(within(panel()).getByRole('button', { name: 'Close' }))
  fireEvent.click(press())
  expect(within(panel()).queryByRole('status')).toBeNull()
  expect(within(panel()).getByRole<HTMLInputElement>('textbox', { name: 'Title' }).value).toBe('')
})

test('a Post nobody knows the end of is not called failed: the issue may be there', async () => {
  outcome = { state: 'unknown' }
  mount()
  fireEvent.click(press())
  write('The Designs tab is empty', 'It says no design.')
  await waitFor(() => expect(postButton().disabled).toBe(false))
  fireEvent.click(postButton())
  expect((await within(panel()).findByRole('alert')).textContent).toBe('The report may have been posted: check the issues of openagt/openagent before you post it again.')
  outcome = POSTED
})

test('a Post that made no issue says why, and the draft stays to be posted again', async () => {
  outcome = { state: 'failed', error: 'HTTP 403: Resource not accessible by personal access token' }
  mount()
  fireEvent.click(press())
  write('The Designs tab is empty', 'It says no design.')
  await waitFor(() => expect(postButton().disabled).toBe(false))
  fireEvent.click(postButton())
  expect((await within(panel()).findByRole('alert')).textContent).toBe('Posting failed. HTTP 403: Resource not accessible by personal access token')
  expect(within(panel()).getByRole<HTMLInputElement>('textbox', { name: 'Title' }).value).toBe('The Designs tab is empty')
  outcome = POSTED
  fireEvent.click(postButton())
  expect((await within(panel()).findByRole('status')).textContent).toBe('Posted as #2791')
})

test('when only some attachments went up, the panel says the issue and what is missing, and keeps the pictures: it is not posted twice', async () => {
  outcome = { ...POSTED, state: 'posted', missing: 'failed to upload picture-1.png' } as Outcome
  mount()
  fireEvent.click(press())
  write('The Designs tab is empty')
  await capture('Page')
  await waitFor(() => expect(attached()).toEqual(['Page']))
  fireEvent.click(postButton())
  expect((await within(panel()).findByRole('alert')).textContent).toBe('Not everything was attached: failed to upload picture-1.png. Add what is missing on the issue’s page.')
  expect(within(panel()).getByRole('status').textContent).toBe('Posted as #2791')
  expect(attached()).toEqual(['Page'])
  expect(within(panel()).queryByRole('button', { name: 'Post' })).toBeNull()
  expect(within(panel()).queryByRole('button', { name: /^Remove/ })).toBeNull()
})

test('a gh too old to attach files: Capture is off and the panel says to update gh, with where; a text alone is still posted', async () => {
  account = { login: 'suleimansh', cannotAttach: 'gh-too-old', version: '0.1.14' }
  mount()
  fireEvent.click(press())
  await waitFor(() => expect(panel().textContent).toContain('The GitHub CLI (gh) on this computer is too old to attach a picture or a video: update it first.'))
  expect(within(panel()).getByRole<HTMLButtonElement>('button', { name: 'Capture' }).disabled).toBe(true)
  expect(within(panel()).getByRole('link', { name: 'update it' }).getAttribute('href')).toBe('https://github.com/cli/cli#installation')
  write('The Designs tab is empty')
  fireEvent.click(postButton())
  expect((await within(panel()).findByRole('status')).textContent).toBe('Posted as #2791')
})

test('a Post refused because gh is too old says so, with how to update it', async () => {
  outcome = { state: 'failed', error: 'The GitHub CLI (gh) on this computer is too old to attach a picture or a video: update gh, then post again.', cannot: 'gh-too-old' }
  mount()
  fireEvent.click(press())
  write('The Designs tab is empty')
  await waitFor(() => expect(postButton().disabled).toBe(false))
  fireEvent.click(postButton())
  expect((await within(panel()).findByRole('alert')).textContent).toBe('Posting failed. The GitHub CLI (gh) on this computer is too old to attach a picture or a video: update gh, then post again. How to update gh')
  expect(within(panel()).getByRole('link', { name: 'How to update gh' }).getAttribute('href')).toBe('https://github.com/cli/cli#installation')
})

const menuItem = (way: string) => screen.findByRole('menuitem', { name: new RegExp(`^${way}`) })

test('Screen and Record are off outside a secure address, each saying why; Page and Area are not', async () => {
  mount()
  fireEvent.click(press())
  fireEvent.click(within(panel()).getByRole('button', { name: 'Capture' }))
  const items = await Promise.all(['Page', 'Area', 'Screen', 'Record'].map(menuItem))
  expect(items.map(item => [item.textContent, item.hasAttribute('data-disabled')])).toEqual([
    ['PageThis page as you see it', false],
    ['AreaThe part of the page you select', false],
    ['ScreenNeeds https or localhost, and a desktop browser', true],
    ['RecordNeeds https or localhost, and a desktop browser', true],
  ])
})

test('Screen takes what the person picks in the browser’s prompt, the panel out of the way meanwhile, and opens it in the editor', async () => {
  vi.mocked(canShare).mockReturnValue(true)
  let picked!: (picture: { canvas: HTMLCanvasElement; ratio: number }) => void
  vi.mocked(captureScreen).mockImplementation(() => new Promise(resolve => (picked = resolve)))
  mount()
  fireEvent.click(press())
  fireEvent.click(within(panel()).getByRole('button', { name: 'Capture' }))
  expect((await menuItem('Screen')).textContent).toBe('ScreenA window or your whole screen')
  fireEvent.click(await menuItem('Screen'))
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Report a bug' })).toBeNull())
  picked({ canvas: canvasOf(3840, 2160), ratio: 2 })
  expect((await editor()).textContent).toContain('Screen1920 × 1080')
  fireEvent.click(screen.getByRole('button', { name: 'Attach to the report' }))
  await waitFor(() => expect(attached()).toEqual(['Screen']))
})

test('a share prompt the person closed says nothing; one that fails says why', async () => {
  vi.mocked(canShare).mockReturnValue(true)
  vi.mocked(captureScreen).mockRejectedValueOnce(Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' }))
  mount()
  fireEvent.click(press())
  await pick('Screen')
  await waitFor(() => expect(panel()).toBeTruthy())
  expect(within(panel()).queryByRole('alert')).toBeNull()
  vi.mocked(captureScreen).mockRejectedValueOnce(new Error('the screen is locked'))
  await pick('Screen')
  await waitFor(() => expect(within(panel()).getByRole('alert').textContent).toBe('Could not capture the screen: the screen is locked'))
})

test('a picture with a frame the page could not draw offers the screen instead, on a secure address', async () => {
  vi.mocked(canShare).mockReturnValue(true)
  document.body.insertAdjacentHTML('beforeend', '<iframe id="board"></iframe>')
  const board = document.getElementById('board') as HTMLIFrameElement
  Object.defineProperty(board, 'contentDocument', { value: null })
  board.getBoundingClientRect = () => ({ left: 0, right: 400, top: 0, bottom: 400, width: 400, height: 400 }) as DOMRect
  vi.mocked(captureScreen).mockResolvedValue({ canvas: canvasOf(1920, 1080), ratio: 1 })
  mount()
  fireEvent.click(press())
  await pick('Page')
  expect((await editor()).textContent).toContain('Part of this page could not be captured, and is blank here.')
  fireEvent.click(screen.getByRole('button', { name: 'Capture the screen instead' }))
  await waitFor(async () => expect((await editor()).textContent).toContain('Screen1920 × 1080'))
  expect((await editor()).textContent).not.toContain('is blank here')
  board.remove()
})

test('Record: a bar with the time and Stop stays over the page, the panel gone; stopped, the video is attached as it is, with its length', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  try {
    vi.mocked(canShare).mockReturnValue(true)
    const stream = fakeStream()
    vi.mocked(share).mockResolvedValue(stream)
    mount()
    fireEvent.click(press())
    await pick('Record')
    const bar = await screen.findByRole('status', { name: 'Recording' })
    expect(screen.queryByRole('dialog', { name: 'Report a bug' })).toBeNull()
    expect(bar.hasAttribute(OWN)).toBe(true)
    expect(bar.textContent).toBe('0:00Stop')
    FakeRecorder.last.give(2000)
    await act(async () => void vi.advanceTimersByTime(42_000))
    expect(bar.textContent).toBe('0:42Stop')
    // The press closed while it records: the recording goes on, its bar over the page.
    fireEvent.click(press())
    expect(screen.getByRole('status', { name: 'Recording' })).toBeTruthy()
    fireEvent.click(press())
    // Its last ten seconds count down.
    await act(async () => void vi.advanceTimersByTime(70_000))
    expect(bar.textContent).toBe('0:08 leftStop')
    fireEvent.click(within(bar).getByRole('button', { name: 'Stop' }))
    await waitFor(() => expect(attached()).toEqual(['1:52']))
    expect(screen.queryByRole('status', { name: 'Recording' })).toBeNull()
    expect(stream.track.stop).toHaveBeenCalled()
    expect(within(panel()).getByRole('button', { name: 'Show video 1, 1:52' })).toBeTruthy()
    expect(panel().querySelector('video')?.getAttribute('src')).toBe('blob:picture-1')

    // Posted, it goes as a video, with no alt text; the panel says what went with the report.
    write('The Designs tab is empty')
    fireEvent.click(postButton())
    expect((await within(panel()).findByRole('status')).textContent).toBe('Posted as #2791')
    expect(panel().textContent).toContain('The Designs tab is empty, with a video.')
    expect(called('stage')).toEqual([{ post: 'report-1', type: 'video/webm', data: expect.any(String) }])
    expect((called('post')[0] as { alts: string[] }).alts).toEqual([''])
  } finally {
    vi.useRealTimers()
  }
})

test('a recording ends by itself when the sharing is stopped from the browser’s bar, and is attached all the same', async () => {
  vi.mocked(canShare).mockReturnValue(true)
  const stream = fakeStream()
  vi.mocked(share).mockResolvedValue(stream)
  mount()
  fireEvent.click(press())
  await pick('Record')
  await screen.findByRole('status', { name: 'Recording' })
  FakeRecorder.last.give(2000)
  act(() => void stream.track.dispatchEvent(new Event('ended')))
  await waitFor(() => expect(attached()).toEqual(['0:00']))
})

test('an account that cannot write to the repository: Capture is off and the panel says why; a text alone is still posted, and a Post refused for it says the same', async () => {
  account = { login: 'outsider', cannotAttach: 'no-write-access', version: '0.1.14' }
  mount()
  fireEvent.click(press())
  await waitFor(() => expect(panel().textContent).toContain('@outsider cannot attach pictures or videos: GitHub requires write access to openagt/openagent.'))
  expect(within(panel()).getByRole<HTMLButtonElement>('button', { name: 'Capture' }).disabled).toBe(true)
  outcome = { state: 'failed', error: '@outsider cannot attach pictures or videos: GitHub requires write access to openagt/openagent. Remove them to post the text alone.', cannot: 'no-write-access' }
  write('The Designs tab is empty')
  fireEvent.click(postButton())
  expect((await within(panel()).findByRole('alert')).textContent).toBe('Posting failed. @outsider cannot attach pictures or videos: GitHub requires write access to openagt/openagent. Remove them to post the text alone.')
  expect(within(panel()).queryByRole('link', { name: 'How to update gh' })).toBeNull()
  outcome = POSTED
  fireEvent.click(postButton())
  expect((await within(panel()).findByRole('status')).textContent).toBe('Posted as #2791')
})
