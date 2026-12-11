import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { forgetRemembered } from '@openagt/ui/module'
import { renderWithHost } from '@openagt/ui/module/testing'
import { DesignCanvas } from './DesignCanvas.js'
import { designsHost } from './test-host.js'

// jsdom lays nothing out: the canvas is told it is 1000 by 600, as a ResizeObserver would.
beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private readonly told: ResizeObserverCallback) {}
      observe() {
        this.told([{ contentRect: { width: 1000, height: 600 } } as ResizeObserverEntry], this as unknown as ResizeObserver)
      }
      disconnect() {}
    },
  )
})
afterEach(() => {
  cleanup()
  forgetRemembered()
  vi.unstubAllGlobals()
})

const DESIGN = {
  title: 'Cart',
  status: 'picked' as const,
  picked: 'a.html',
  boards: [
    { file: 'today.html', title: 'Today', x: 0, y: 0, w: 1280, h: 800 },
    { file: 'a.html', title: 'A · Side', x: 1400, y: 0, w: 1280, h: 800 },
  ],
}

function show() {
  const host = designsHost((name, input) => (name === 'board' ? { html: `<p>${String(input['file'])}</p>` } : null))
  renderWithHost(<DesignCanvas design={DESIGN} written={{ 'today.html': '1', 'a.html': '2' }} at={{ projectId: 'p', folder: '2026-12-11_cart' }} fitKey="cart" />, host)
  return host
}

describe('the canvas', () => {
  test('fits its boards, each in a sandboxed frame with no origin of the dashboard’s, its title above it', async () => {
    show()
    const frame = (await screen.findByTitle('A · Side')) as HTMLIFrameElement
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts')
    expect(frame.getAttribute('srcdoc')).toBe('<p>a.html</p>')
    expect(screen.getByText('Today')).toBeTruthy()
    expect(screen.getByText('Picked')).toBeTruthy()
    // React Flow's dots, closer: a 1px dot every 16 at 100%, both times the zoom.
    const pattern = document.querySelector('pattern')!
    expect(Number(pattern.getAttribute('width'))).toBeCloseTo(16 * 0.3373, 2)
    expect(Number(pattern.querySelector('circle')!.getAttribute('r'))).toBeCloseTo(0.5 * 0.3373, 3)
    // 2680 wide in 1000, 48 around it.
    expect(screen.getByRole('button', { name: /^Zoom \d+%/ }).textContent).toBe('34%')
  })

  test('− and + zoom, the percent goes to 100%, Fit fits again, and the wheel zooms', async () => {
    show()
    const percent = await screen.findByRole('button', { name: /^Zoom \d+%/ })
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    expect(percent.textContent).toBe('42%')
    fireEvent.click(percent)
    expect(percent.textContent).toBe('100%')
    fireEvent.click(screen.getByRole('button', { name: 'Fit' }))
    expect(percent.textContent).toBe('34%')
    act(() => {
      screen.getByRole('application').dispatchEvent(new WheelEvent('wheel', { deltaY: -100, clientX: 500, clientY: 300, bubbles: true, cancelable: true }))
    })
    expect(Number.parseInt(percent.textContent!)).toBeGreaterThan(34)
  })

  test('a drag pans, under one cover over every board while it lasts', async () => {
    show()
    const canvas = await screen.findByRole('application')
    const world = () => (canvas.querySelector(':scope > .origin-top-left') as HTMLElement).style.transform
    const dots = () => canvas.querySelector('pattern')!.getAttribute('x')
    const before = world()
    const dotsBefore = dots()
    fireEvent.pointerDown(canvas, { button: 0, pointerId: 1, clientX: 100, clientY: 100 })
    canvas.setPointerCapture = () => {}
    fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 160, clientY: 130 })
    expect(world()).not.toBe(before)
    expect(dots()).not.toBe(dotsBefore)
    expect(canvas.querySelector('[data-pan-cover]')).toBeTruthy()
    fireEvent.pointerUp(canvas, { pointerId: 1, clientX: 160, clientY: 130 })
    expect(canvas.querySelector('[data-pan-cover]')).toBeNull()
  })
})
