import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { forgetRemembered } from '@openagt/ui/module'
import { renderWithHost } from '@openagt/ui/module/testing'
import { DesignCanvas } from './DesignCanvas.js'
import { designsHost } from './test-host.js'

// A board's own controls on the canvas (a bar of colours, of layouts, which its page marks
// `data-control`): a click presses one in its board, and picks nothing. The board's frame answers
// as the bridge in it does. jsdom lays nothing out: the canvas is told it is 1000 by 600.

beforeEach(() => {
  HTMLElement.prototype.setPointerCapture = () => {}
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private readonly told: ResizeObserverCallback) {}
      observe() {
        this.told([{ contentRect: { width: 1000, height: 600 } } as ResizeObserverEntry], this as unknown as ResizeObserver)
      }
      unobserve() {}
      disconnect() {}
    },
  )
})
afterEach(() => {
  cleanup()
  forgetRemembered()
  vi.unstubAllGlobals()
})

const DESIGN = { title: 'Repairs', status: 'open' as const, boards: [{ file: 'landing.html', title: 'Landing', x: 0, y: 0, w: 1280, h: 800 }] }
// What the fake board answers: a button of its bar of colours, and a heading that is no control.
const FOREST = { label: 'button · Forest', selector: 'nav > button', rect: { x: 100, y: 0, w: 100, h: 40 } }
const TITLE = { label: 'h1 · Fixed by Friday', selector: 'h1', rect: { x: 0, y: 100, w: 600, h: 80 } }
const handOf = (path: number[], tag: string, said: string) => ({ path, tag, words: true, said, css: '', looks: {}, layers: path.map(() => 'Box') })
type Asked = { designs: string; ask?: number; x?: number; y?: number; edit?: true; press?: true }

/** The canvas, its one board answering: a control in the top 40 pixels of its page, a heading under it. */
async function shown() {
  const host = designsHost((name, input) => (name === 'board' ? { html: `<p>${String(input['file'])}</p>` } : null))
  renderWithHost(<DesignCanvas design={DESIGN} written={{ 'landing.html': '1' }} at={{ projectId: 'p', folder: '2026-12-13_repairs' }} fitKey="repairs" onSend={async () => ({ ok: false as const, error: 'not sent' })} onHand={async () => ({ ok: true as const, stamp: '2', was: '1' })} />, host)
  const frame = (await screen.findByTitle('Landing')) as HTMLIFrameElement
  await new Promise(resolve => {
    frame.addEventListener('load', resolve, { once: true })
    setTimeout(resolve, 300)
  })
  const page = frame.contentWindow!
  const asked: Asked[] = []
  vi.spyOn(page, 'postMessage').mockImplementation(((message: Asked) => {
    asked.push(message)
    if (message.designs !== 'at' && message.designs !== 'element') return
    const control = message.designs === 'at' && message.y! < 40
    const answer = { designs: 'at', ask: message.ask, element: control ? FOREST : TITLE, hand: control ? handOf([0, 1], 'button', 'Forest') : handOf([1], 'h1', 'Fixed by Friday'), ...(control ? { control: true } : {}), ...(message.edit ? { edit: true } : {}) }
    queueMicrotask(() => act(() => void window.dispatchEvent(new MessageEvent('message', { data: answer, source: page }))))
  }) as typeof page.postMessage)
  const cover = document.querySelector<HTMLElement>('[data-board-cover="landing.html"]')!
  // A point of the control's, and one of the heading's, by the board's own pixels: where the canvas draws them.
  const [left, top, scale] = [Number.parseFloat(cover.style.left), Number.parseFloat(cover.style.top), Number.parseFloat(cover.style.width) / 1280]
  const on = (x: number, y: number) => ({ clientX: left + x * scale, clientY: top + y * scale })
  const [ON_CONTROL, ON_TITLE] = [on(150, 20), on(300, 140)]
  const click = (at: { clientX: number; clientY: number }) => {
    fireEvent.pointerDown(cover, { button: 0, pointerId: 1, ...at })
    fireEvent.pointerUp(cover, { pointerId: 1, ...at })
  }
  const ats = () => asked.filter(each => each.designs === 'at')
  return { asked, ats, cover, click, ON_CONTROL, ON_TITLE }
}
const settled = () => act(() => new Promise<void>(resolve => setTimeout(resolve, 30)))

describe("a board's own controls, on the canvas", () => {
  test('a click presses the control in its board, and picks nothing; a click on anything else picks it', async () => {
    const { ats, click, ON_CONTROL, ON_TITLE } = await shown()
    click(ON_CONTROL)
    await waitFor(() => expect(ats().at(-1)).toMatchObject({ press: true }))
    expect(ats().at(-1)!.y!, 'in the control, by the board\'s own pixels').toBeLessThan(40)
    await settled()
    expect(document.querySelector('[data-outline="picked"]'), 'not picked').toBeNull()
    expect(screen.queryByRole('toolbar', { name: /what to do$/ })).toBeNull()

    click(ON_TITLE)
    expect(await screen.findByRole('toolbar', { name: 'h1 · Fixed by Friday: what to do' })).toBeTruthy()
    // What is picked stays picked while a control is pressed: a tweak tried on it.
    click(ON_CONTROL)
    await settled()
    expect(screen.getByRole('toolbar', { name: 'h1 · Fixed by Friday: what to do' })).toBeTruthy()
  })

  test('the pointer on a control is a hand, and outlines nothing; on anything else, its outline', async () => {
    const { cover, ON_CONTROL, ON_TITLE } = await shown()
    fireEvent.pointerMove(cover, { pointerId: 1, ...ON_TITLE })
    await waitFor(() => expect(document.querySelector('[data-outline="hover"]')).toBeTruthy())
    expect(cover.className).not.toContain('cursor-pointer')
    fireEvent.pointerMove(cover, { pointerId: 1, ...ON_CONTROL })
    await waitFor(() => expect(cover.className).toContain('cursor-pointer'))
    expect(document.querySelector('[data-outline="hover"]')).toBeNull()
  })

  test('a double click picks the control, its words typed over; and the pointer of Ask the agent picks it, pressing nothing', async () => {
    const { asked, ats, cover, click, ON_CONTROL } = await shown()
    // The two clicks of a double click press it, as they would in the page; the double click itself picks.
    click(ON_CONTROL)
    await waitFor(() => expect(ats().at(-1)).toMatchObject({ press: true }))
    fireEvent.doubleClick(cover, ON_CONTROL)
    expect(await screen.findByRole('toolbar', { name: 'button · Forest: what to do' })).toBeTruthy()
    expect(ats().at(-1)).toMatchObject({ edit: true })
    expect(ats().at(-1)).not.toHaveProperty('press')
    await waitFor(() => expect(asked.at(-1)).toMatchObject({ designs: 'words', path: [0, 1] }))
    cleanup()

    const again = await shown()
    fireEvent.click(screen.getByRole('button', { name: 'Ask the agent' }))
    fireEvent.click(within(await screen.findByRole('region', { name: 'Ask the agent' })).getByRole('button', { name: 'Point at an element' }))
    again.click(again.ON_CONTROL)
    await waitFor(() => expect(document.querySelector('[data-outline="picked"]')).toBeTruthy())
    expect(again.ats().at(-1)).not.toHaveProperty('press')
  })
})
