import { IMAGE_MAX_BYTES } from '@openagt/agent-driver/browser'

// Where the page finds the images kept on this computer, and what it sends to have one kept: the
// store itself is agent-driver's. Browser-safe, no `node:*`.

/**
 * The most a call that keeps an image is sent, as JSON (`keepImage`): the largest image it keeps,
 * in base64, and room for its kind beside it.
 */
export const IMAGE_CALL_INPUT = Math.ceil(IMAGE_MAX_BYTES / 3) * 4 + 1024

/** Where the app serves the images kept on this computer (`ui.routes`): `/_images/<name>`. */
export const IMAGES_ROUTE = '/_images'

/** Where the page loads the image kept under `name`. */
export function imageAddress(name: string): string {
  return `${IMAGES_ROUTE}/${encodeURIComponent(name)}`
}
