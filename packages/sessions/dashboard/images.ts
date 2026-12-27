import type { OptionPlaces } from '@openagt/ui/module'
import { IMAGE_KINDS, IMAGE_MAX_BYTES, IMAGE_MAX_EDGE, IMAGE_TYPES, IMAGES_PER_MESSAGE } from '@openagt/agent-driver/browser'
import { imageAddress } from '../src/image-address.js'
import { server } from './reads.js'

/** The image's bytes as base64, the way a call carries them. */
async function base64(image: Blob): Promise<string> {
  const bytes = new Uint8Array(await image.arrayBuffer())
  let text = ''
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000))
  return btoa(text)
}

/**
 * Where the images a message goes with are kept (`composer.attachments`): this computer's store, which a
 * run here is handed them from. The message box keeps each through the server part as it comes in,
 * and shows a kept one from the module's route.
 */
export const images: { place: 'composer.attachments'; id: string } & OptionPlaces['composer.attachments'] = {
  place: 'composer.attachments',
  id: 'images',
  images: { types: IMAGE_TYPES, kinds: IMAGE_KINDS, maxEdge: IMAGE_MAX_EDGE },
  maxBytes: IMAGE_MAX_BYTES,
  perMessage: IMAGES_PER_MESSAGE,
  keep: async (host, { data }) => server(host).keepImage({ type: data.type, data: await base64(data) }),
  src: imageAddress,
}
