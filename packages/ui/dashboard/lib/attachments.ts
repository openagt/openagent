// What a message goes with, as the dashboard carries it: one list of the names its images and its
// files were kept under, in the order they went into the box. The two read apart by their names:
// an image's is its hash and its kind (`<sha256>.png`, `composer.images`), a file's its hash and its
// own name (`<sha256>/report.pdf`, `composer.files`). A message, a Start and a run's log name the
// two apart (`images`, `files`): split there, and joined again as they are read.

/** Whether the kept name `name` is a file's, not an image's. */
export function isKeptFile(name: string): boolean {
  return name.includes('/')
}

/** The file's own name, past the hash it is kept under. */
export function keptFileName(name: string): string {
  return name.slice(name.indexOf('/') + 1)
}

/** A message's attachments as a message names them: its images and its files, each only when there is one. */
export function splitAttachments(names: readonly string[]): { images?: string[]; files?: string[] } {
  const images = names.filter(name => !isKeptFile(name))
  const files = names.filter(isKeptFile)
  return { ...(images.length > 0 ? { images } : {}), ...(files.length > 0 ? { files } : {}) }
}

/** The attachments of what names its images and files apart (a run's event, a Start): none when it names neither. */
export function attachmentsOf(of: { images?: readonly string[] | undefined; files?: readonly string[] | undefined }): string[] | undefined {
  const names = [...(of.images ?? []), ...(of.files ?? [])]
  return names.length > 0 ? names : undefined
}
