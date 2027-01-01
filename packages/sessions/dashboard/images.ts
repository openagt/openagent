import { IMAGE_MAX_BYTES, IMAGE_MAX_EDGE, IMAGE_TYPES, IMAGES_PER_MESSAGE } from '@openagt/agent-driver/browser'
import { imageAddress } from '../src/in-dashboard/image-address.js'
import { sessionsServer } from './parts/server.js'

/** What keeping an image or a file answers: the name it is kept under, or why it was not. */
export type Kept = { ok: true; name: string } | { ok: false; error: string }

/** The image's bytes as base64, the way a call carries them. */
async function base64(image: Blob): Promise<string> {
  const bytes = new Uint8Array(await image.arrayBuffer())
  let text = ''
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000))
  return btoa(text)
}

/**
 * Where the images a message goes with are kept: this computer's store, which a
 * session here is handed them from. The message box keeps each through the server part as it comes in,
 * and shows a kept one from the package's route.
 */
export const images = {
  /** The media types it keeps: an image of another goes as a file. */
  types: IMAGE_TYPES as readonly string[],
  /** The most pixels one is wide or high: the box draws a larger one smaller. */
  maxEdge: IMAGE_MAX_EDGE,
  maxBytes: IMAGE_MAX_BYTES,
  perMessage: IMAGES_PER_MESSAGE,
  /** Keep the image, its bytes and its media type as `data` has them: the name a message names it by, or why it was not kept, in words. */
  keep: async (data: Blob): Promise<Kept> => sessionsServer.keepImage({ type: data.type, data: await base64(data) }),
  /** Where the page loads the one kept under a name. */
  src: imageAddress,
}
