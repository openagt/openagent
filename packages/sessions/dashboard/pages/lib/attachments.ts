// What a message goes with, as the dashboard carries it: one list of the names its images and its
// files were kept under, in the order they went into the box. The two read apart by their names:
// an image's is its hash and its kind (`<sha256>.png`), a file's its hash and its
// own name (`<sha256>/report.pdf`). A message, a Start and a session's log name the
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

/** The attachments of what names its images and files apart (a session's event, a Start): none when it names neither. */
export function attachmentsOf(of: { images?: readonly string[] | undefined; files?: readonly string[] | undefined }): string[] | undefined {
  const names = [...(of.images ?? []), ...(of.files ?? [])]
  return names.length > 0 ? names : undefined
}

/** A message in words where its images and files are not drawn (a queued one's row, the jump list): its own, else how many of each it is: `2 images and 1 file`. */
export function messageWords(text: string, attachments: readonly string[] = []): string {
  if (text.trim() !== '' || attachments.length === 0) return text
  const files = attachments.filter(isKeptFile).length
  const counted = (count: number, one: string): string[] => (count === 0 ? [] : [`${count} ${one}${count === 1 ? '' : 's'}`])
  return [...counted(attachments.length - files, 'image'), ...counted(files, 'file')].join(' and ')
}
