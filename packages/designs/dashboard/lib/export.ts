import type { ModuleHost } from '@openagt/ui/module'
import type { ExportAs } from '../../src/export.js'
import { designsClient } from './client.js'
import { download } from './picture.js'

// A design as a file to keep, from its Share menu: the server makes it (`exportDesign`), and the
// page downloads it.

/** What the Share menu downloads, in its order: what each is called, and what it gives. */
export const EXPORTS: readonly { as: ExportAs; label: string; gives: string }[] = [
  { as: 'png', label: 'Download as PNG', gives: "This page's boards in one picture" },
  { as: 'pdf', label: 'Download as PDF', gives: 'Every board, one per PDF page' },
  { as: 'html', label: 'Download as HTML', gives: 'Every board, zipped' },
]

/** Download a design as one file, its boards in the views the page shows them in; a PNG with the boards of `page` of it, in a design of several. Throws, in words for the person, when it cannot be made. */
export async function downloadDesign(host: Pick<ModuleHost, 'call'>, at: { projectId: string; folder: string }, as: ExportAs, states: Readonly<Record<string, string>>, page?: string): Promise<void> {
  const made = await designsClient(host).exported(at.projectId, { folder: at.folder, as, states: { ...states }, ...(page !== undefined ? { page } : {}) })
  if (!made.ok) throw new Error(made.error)
  download(new Blob([Uint8Array.from(atob(made.data), char => char.charCodeAt(0))], { type: made.type }), made.name)
}
