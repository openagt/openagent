// A report as it is written: what the panel holds until it is posted. Kept in the view's state,
// which the rail keeps mounted, so a close or another page keeps it; a reload does not.

/** One picture or video of a report, as taken: the file, and where the panel shows it from. */
export interface Attachment {
  id: string
  kind: 'picture' | 'video'
  /** How it was taken, in a word: what its thumbnail says ("Area"). */
  label: string
  blob: Blob
  /** The blob's address in this page, for its thumbnail: revoked when the attachment goes. */
  url: string
}

export interface Draft {
  title: string
  text: string
  attachments: Attachment[]
}

export const EMPTY: Draft = { title: '', text: '', attachments: [] }

let made = 0

/** `blob` as an attachment of a report. */
export function attachmentOf(kind: Attachment['kind'], label: string, blob: Blob): Attachment {
  return { id: `${Date.now()}-${++made}`, kind, label, blob, url: URL.createObjectURL(blob) }
}

/** Forget an attachment's address in this page: it is in no report any more. */
export function dropped(attachment: Attachment): void {
  URL.revokeObjectURL(attachment.url)
}
