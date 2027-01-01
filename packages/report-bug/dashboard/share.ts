import type { Picture } from './capture.js'

// What goes through the browser's share prompt: a picture of a window or of the whole screen, and
// a video of either or of this tab. A page cannot see beyond its own elements any other way, so the
// browser asks each time, and only on a secure address (https, or localhost): on a plain http one,
// such as a Tailscale name, there is no prompt to ask with.

/** How a shared screen is asked for: the browser's own picker, by default `getDisplayMedia`. */
export type Share = () => Promise<MediaStream>

/** Whether this page may ask to share a screen: a secure address, in a browser that has the prompt. */
export function canShare(): boolean {
  return window.isSecureContext && typeof navigator.mediaDevices?.getDisplayMedia === 'function'
}

/** Why sharing is off here, said on the choices that need it. */
export const NEEDS_SECURE = 'Needs https or localhost, and a desktop browser'

/** The browser's picker: this tab among its tabs, a window, or the whole screen; no sound. */
export const share: Share = () =>
  navigator.mediaDevices.getDisplayMedia({
    video: true,
    audio: false,
    // Chrome leaves the tab that asks out of its list unless told: it is the one a report is most often about.
    ...({ selfBrowserSurface: 'include' } as object),
  })

/** Whether sharing failed because the person closed the prompt: nothing to say then. */
export function wasDeclined(err: unknown): boolean {
  return err instanceof Error && (err.name === 'NotAllowedError' || err.name === 'AbortError')
}

/** Stop sharing: the browser's own "Stop sharing" bar goes with it. */
export function stopSharing(stream: MediaStream): void {
  for (const track of stream.getTracks()) track.stop()
}

/** How long the browser's picker takes to leave the screen once it answered: a frame taken sooner may hold it. */
const SETTLE_MS = 300

/** One frame of `stream`, as a canvas of its size. */
async function frameOf(stream: MediaStream): Promise<HTMLCanvasElement> {
  const video = document.createElement('video')
  video.srcObject = stream
  video.muted = true
  video.playsInline = true
  await video.play()
  await new Promise(resolve => setTimeout(resolve, SETTLE_MS))
  const canvas = document.createElement('canvas')
  canvas.width = video.videoWidth
  canvas.height = video.videoHeight
  canvas.getContext('2d')!.drawImage(video, 0, 0)
  video.pause()
  video.srcObject = null
  return canvas
}

/**
 * A picture of what the person picks in the browser's prompt: a tab, a window or the whole screen,
 * one frame of it, the sharing stopped at once. Throws what the prompt throws when it is closed
 * ({@link wasDeclined}).
 */
export async function captureScreen(ask: Share = share, frame: (stream: MediaStream) => Promise<HTMLCanvasElement> = frameOf): Promise<Picture> {
  const stream = await ask()
  try {
    return { canvas: await frame(stream), ratio: window.devicePixelRatio || 1 }
  } finally {
    stopSharing(stream)
  }
}
