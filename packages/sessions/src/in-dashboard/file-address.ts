// Where the page sends a file to be kept on this computer, and finds the ones kept: the store itself
// is agent-driver's. Browser-safe, no `node:*`.

/** Where the app keeps a file sent to it and serves the files kept on this computer (`ui.routes`): `/_files`, `/_files/<name>`. */
export const FILES_ROUTE = '/_files'

/** The header a file's own name comes in as it is sent to be kept, URI-encoded: a page of another site cannot send it. */
export const FILE_NAME_HEADER = 'x-openagent-file-name'

/** Where the page downloads the file kept under `name`. */
export function fileAddress(name: string): string {
  return `${FILES_ROUTE}/${name.split('/').map(encodeURIComponent).join('/')}`
}
