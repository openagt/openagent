import { FILE_MAX } from '../src/limits.js'
import { stopSharing } from './share.js'

// A video of what the person shares (#2768): this tab, a window or the screen, recorded by the
// browser's `MediaRecorder` at a bit rate that keeps two minutes under what GitHub takes (10 MB in
// a repository of a free plan). It stops on Stop, when the sharing is stopped from the browser's
// own bar, at its longest length, or before its file would be too large, whichever comes first.

/** The longest a recording runs, in seconds. */
export const RECORD_MAX_S = 120
/** The bit rate asked for: two minutes of it are 9 MB. */
export const RECORD_BITS = 600_000
/** How large a recording may grow before it is stopped: under GitHub's limit, with room for what the recorder still holds. */
const SIZE_STOP = FILE_MAX - 512 * 1024

/** The kinds of video GitHub plays that a browser records, best first: MP4 (H.264), which plays everywhere, then WebM. */
const TYPES = ['video/mp4;codecs=avc1.42E01E', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'] as const

/** The type this browser records in: the first of {@link TYPES} it knows. */
export function recordType(supports: (type: string) => boolean = type => MediaRecorder.isTypeSupported(type)): string {
  return TYPES.find(supports) ?? 'video/webm'
}

/** A recording that ended: its file, and how long it ran. */
export interface Recorded {
  blob: Blob
  seconds: number
}

/** A recording under way. */
export interface Recording {
  /** Stop it: {@link Recording.done} then answers. */
  stop(): void
  /** The recording, once it stopped, however it did. */
  done: Promise<Recorded>
}

/** A length in seconds as a clock says it: `0:42`. */
export function clock(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`
}

/**
 * Record `stream` until it is stopped, the sharing ends, or it is as long or as large as it may
 * be. `onSecond` is told how long it has run, each second. The sharing is stopped with it.
 */
export function record(stream: MediaStream, onSecond: (seconds: number) => void, Recorder: typeof MediaRecorder = MediaRecorder): Recording {
  const mimeType = recordType(type => Recorder.isTypeSupported(type))
  const recorder = new Recorder(stream, { mimeType, videoBitsPerSecond: RECORD_BITS })
  const parts: Blob[] = []
  let size = 0
  let seconds = 0
  const stop = () => {
    if (recorder.state !== 'inactive') recorder.stop()
  }
  const timer = setInterval(() => {
    seconds += 1
    onSecond(seconds)
    if (seconds >= RECORD_MAX_S) stop()
  }, 1000)
  const done = new Promise<Recorded>((resolve, reject) => {
    recorder.ondataavailable = event => {
      if (event.data.size === 0) return
      parts.push(event.data)
      size += event.data.size
      if (size >= SIZE_STOP) stop()
    }
    const ended = () => {
      clearInterval(timer)
      stopSharing(stream)
    }
    recorder.onstop = () => {
      ended()
      // Its type alone, without the codec: what the file is kept and attached as.
      resolve({ blob: new Blob(parts, { type: mimeType.split(';')[0]! }), seconds })
    }
    recorder.onerror = () => {
      ended()
      reject(new Error('The browser could not record it.'))
    }
  })
  // The browser's own "Stop sharing" ends the track: the recording ends with it.
  for (const track of stream.getVideoTracks()) track.addEventListener('ended', stop)
  // A part each second, so its size is known while it grows.
  recorder.start(1000)
  return { stop, done }
}
