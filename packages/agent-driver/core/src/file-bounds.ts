// The files a person's messages go with, as the message box and this computer's store both speak of
// them: browser-safe, no `node:*` (the files themselves are `files.ts`'). What the box offers
// (`composer.attachments`), the store keeps and the page sends are these bounds.

/** The most bytes a file is kept at. */
export const FILE_MAX_BYTES = 100 * 1024 * 1024

/** That most in words. */
export const FILE_MAX_SIZE = '100 MB'

/** The most files one message goes with. */
export const FILES_PER_MESSAGE = 20
