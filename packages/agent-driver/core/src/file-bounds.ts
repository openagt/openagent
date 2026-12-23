// The files a person's messages go with, as the message box and this computer's store both speak of
// them: browser-safe, no `node:*` (the files themselves are `files.ts`'). What the box offers
// (`composer.attachments`), the store keeps and the route takes are these bounds.

/** The most bytes a file is kept at. */
export const FILE_MAX_BYTES = 100 * 1024 * 1024

/** That most in words. */
export const FILE_MAX_SIZE = '100 MB'

/** The most files one message goes with. */
export const FILES_PER_MESSAGE = 20

/** Where the app keeps a file sent to it and serves the files kept on this computer (`app.route`): `/_files`, `/_files/<name>`. */
export const FILES_ROUTE = '/_files'

/** The header a file's own name comes in as it is sent to be kept, URI-encoded: a page of another site cannot send it. */
export const FILE_NAME_HEADER = 'x-openagent-file-name'

/** Where the page downloads the file kept under `name`. */
export function fileAddress(name: string): string {
  return `${FILES_ROUTE}/${name.split('/').map(encodeURIComponent).join('/')}`
}
