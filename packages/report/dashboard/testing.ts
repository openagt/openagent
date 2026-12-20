import { vi } from 'vitest'

// What the browser does that jsdom does not, for the tests: a canvas that draws, a PNG made of it,
// and an address for a blob.

/** Every `drawImage` a canvas of this test was asked for, in order. */
export const drawn: unknown[][] = []

/** Canvases draw (recorded in {@link drawn}) and become a PNG; a blob gets an address. */
export function fakeCanvases(): void {
  drawn.length = 0
  let made = 0
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => new Proxy({ drawImage: (...args: unknown[]) => void drawn.push(args) }, { get: (target, key) => (key in target ? target[key as 'drawImage'] : () => {}), set: () => true })) as never)
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (this: HTMLCanvasElement, callback) {
    callback(new Blob([`png ${this.width}x${this.height}`], { type: 'image/png' }))
  })
  URL.createObjectURL = vi.fn(() => `blob:picture-${++made}`)
  URL.revokeObjectURL = vi.fn()
}

/** A canvas of this size: what drawing a page gives. */
export function canvasOf(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return canvas
}
