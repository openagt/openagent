import { vi } from 'vitest'

// What the browser does that jsdom does not, for the tests: a canvas that draws, a PNG made of it,
// and an address for a blob.

/** Everything the canvases of this test were asked to draw, in order: a method with its arguments, or a property set (`fillStyle=`) with its value. */
export const drawn: unknown[][] = []

/** What was drawn by the methods `names`, in order. */
export function drawnBy(...names: string[]): unknown[][] {
  return drawn.filter(([name]) => names.includes(name as string))
}

/** Canvases draw (recorded in {@link drawn}) and become a PNG; a blob gets an address. A text is 7 pixels wide a character. */
export function fakeCanvases(): void {
  drawn.length = 0
  let made = 0
  const context = new Proxy(
    {},
    {
      get: (_, key: string) => (key === 'measureText' ? (text: string) => ({ width: text.length * 7 }) : (...args: unknown[]) => void drawn.push([key, ...args])),
      set: (_, key: string, value) => (drawn.push([`${key}=`, value]), true),
    },
  )
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => context) as never)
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

/** A screen being shared, as far as the plugin uses one: a video track that can end, and be stopped. */
export function fakeStream(): MediaStream & { track: EventTarget & { stop: ReturnType<typeof vi.fn> } } {
  const track = Object.assign(new EventTarget(), { stop: vi.fn() })
  return { track, getTracks: () => [track], getVideoTracks: () => [track] } as never
}

/** The browser's recorder, as far as the plugin uses it: it records what a test gives it, and its last instance is at hand. */
export class FakeRecorder {
  /** The types this browser records in. */
  static supported: string[] = ['video/webm']
  static isTypeSupported = (type: string): boolean => FakeRecorder.supported.includes(type)
  static last: FakeRecorder
  state: 'inactive' | 'recording' = 'inactive'
  slice: number | undefined
  ondataavailable: ((event: { data: Blob }) => void) | null = null
  onstop: (() => void) | null = null
  onerror: (() => void) | null = null
  constructor(
    readonly stream: MediaStream,
    readonly options: { mimeType: string; videoBitsPerSecond: number },
  ) {
    FakeRecorder.last = this
  }
  start(slice?: number): void {
    this.state = 'recording'
    this.slice = slice
  }
  /** The recorder hands over what it recorded since the last part. */
  give(bytes: number): void {
    this.ondataavailable?.({ data: new Blob([new Uint8Array(bytes)]) })
  }
  stop(): void {
    this.state = 'inactive'
    this.give(4)
    this.onstop?.()
  }
}
