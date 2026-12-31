import { useEffect, useRef, useState } from 'react'
import { formatBytes, isUnreachable, UNREACHABLE_SAID } from '@openagt/ui/module'
import { keepDraftAttachments, keptDraftAttachments } from '@openagt/ui/module/sessions'
import { files } from '../../files.js'
import { images } from '../../images.js'
import { isKeptFile, keptFileName } from './attachments.js'

// What a message goes with: the images and the files dropped, pasted or picked into the box, each
// kept as soon as it is in the box (`images.ts`, `files.ts`), and named in the message by the name it
// was kept under. An image the agent reads goes as an image; any other file, a PDF, a Zip, a picture
// of a kind it does not read, as a file. The box shows each at once, an image from the file itself
// while it goes, a file by its name and size.

/** An image or a file in the box. */
export interface BoxAttachment {
  /** The box's own name for it, unique while it is in the box. */
  key: string
  /** An image's: what its tile shows, the file read in this browser, else the dashboard's copy. A file's: where it downloads, once kept. */
  src: string
  /** It is a file, not an image: its own name, and its size when the box read it. */
  file?: { name: string; size?: number } | undefined
  /** The name the dashboard kept it under; absent while it goes, or when it could not be kept. */
  name?: string | undefined
  /** Why it could not be kept: it stays in the box, said, until it is taken out. */
  error?: string | undefined
}

/**
 * The files among what was dropped or pasted. A paste that carries words too (a copied page or
 * document, with a picture of itself beside them) is the words', but for the names of the files themselves,
 * which a Mac's Finder puts beside them.
 */
export function droppedFiles(data: DataTransfer | null, { pasted = false }: { pasted?: boolean } = {}): File[] {
  if (!data) return []
  const files = Array.from(data.files)
  const words = pasted ? data.getData('text/plain').split(/[\r\n]+/).filter(Boolean) : []
  return words.every(line => files.some(file => file.name === line)) ? files : []
}

let made = 0
const freshKey = (): string => `attachment-${(made += 1)}`

/** An image or a file the box holds again, kept already: shown from the kept copy. */
export function keptAttachment(name: string): BoxAttachment {
  if (isKeptFile(name)) return { key: freshKey(), src: files.src(name), name, file: { name: keptFileName(name) } }
  return { key: freshKey(), src: images.src(name), name }
}

/** The names a box's images and files were kept under, in their order. */
export function attachmentNames(attachments: readonly BoxAttachment[]): string[] {
  return attachments.flatMap(one => (one.name !== undefined ? [one.name] : []))
}

/** What the box's images and files hold a send for, in words; none when they hold none. */
export function attachmentsHold(attachments: readonly BoxAttachment[]): string | undefined {
  if (attachments.some(one => one.error !== undefined)) return attachments.some(one => one.error !== undefined && one.file === undefined) ? 'Remove the image that could not be attached' : 'Remove the file that could not be attached'
  if (attachments.some(one => one.name === undefined)) return attachments.some(one => one.name === undefined && one.file === undefined) ? 'The images are still uploading' : 'The files are still uploading'
  return undefined
}

/**
 * The images and files of the box `draftKey` names: those it was left with, kept with its draft
 * across a reload; what drops, pastes and picks add, each kept at once; and what takes them out.
 */
export function useBoxAttachments(draftKey: string | undefined) {
  const [attachments, setAttachments] = useState<BoxAttachment[]>(() => (draftKey !== undefined ? keptDraftAttachments(draftKey).map(keptAttachment) : []))
  const latest = useRef(attachments)
  latest.current = attachments
  // The kept ones go with the draft, so a reload brings them back.
  const names = attachmentNames(attachments).join('\n')
  useEffect(() => {
    if (draftKey !== undefined) keepDraftAttachments(draftKey, names === '' ? [] : names.split('\n'))
  }, [draftKey, names])
  // A file read in this browser is let go once its tile is.
  useEffect(() => () => latest.current.forEach(release), [])
  const update = (key: string, change: Partial<BoxAttachment>) => setAttachments(current => current.map(one => (one.key === key ? { ...one, ...change } : one)))
  return {
    attachments,
    /** Add `added`, as many of each kind as one message goes with: answers how many were left out for that. */
    add(added: File[]): number {
      const count = (kind: 'image' | 'file') => latest.current.filter(one => (one.file !== undefined) === (kind === 'file')).length
      const room = { image: Math.max(0, images.perMessage - count('image')), file: Math.max(0, files.perMessage - count('file')) }
      let past = 0
      const taken: { file: File; attachment: BoxAttachment; as: 'image' | 'file' }[] = []
      for (const file of added) {
        const as = images.types.includes(file.type) ? 'image' : 'file'
        if (room[as] === 0) past += 1
        else {
          room[as] -= 1
          taken.push({ file, as, attachment: as === 'image' ? { key: freshKey(), src: URL.createObjectURL(file) } : { key: freshKey(), src: '', file: { name: file.name, size: file.size } } })
        }
      }
      setAttachments(current => [...current, ...taken.map(one => one.attachment)])
      for (const { file, as, attachment } of taken) {
        if (as === 'image') void keepBoxImage(file).then(kept => update(attachment.key, 'name' in kept ? { name: kept.name } : { error: kept.error }))
        else void keepBoxFile(file).then(kept => update(attachment.key, 'name' in kept ? { name: kept.name, src: files.src(kept.name) } : { error: kept.error }))
      }
      return past
    },
    remove(key: string): void {
      const one = latest.current.find(attachment => attachment.key === key)
      if (one) release(one)
      setAttachments(current => current.filter(attachment => attachment.key !== key))
    },
    /** Empty the box's images and files; answers the names of those it held, for {@link restore}. */
    clear(): string[] {
      const was = attachmentNames(latest.current)
      latest.current.forEach(release)
      setAttachments([])
      // At once, not once the box draws again: a box emptied by a start is gone before it does.
      if (draftKey !== undefined) keepDraftAttachments(draftKey, [])
      return was
    },
    /** Put back images and files {@link clear} took, before those added since. */
    restore(names: readonly string[]): void {
      setAttachments(current => [...names.map(keptAttachment), ...current])
    },
  }
}

/** Let go of the file a tile shows, when it was read in this browser. */
function release(attachment: BoxAttachment): void {
  if (attachment.src.startsWith('blob:')) URL.revokeObjectURL(attachment.src)
}

/** Why a keep that threw did not keep, in words: only a call that never reached OpenAgent is OpenAgent's absence; one it refused says why. */
function keepFailed(what: 'image' | 'file', err: unknown): { error: string } {
  if (isUnreachable(err) || !(err instanceof Error)) return { error: `Could not attach the ${what}. ${UNREACHABLE_SAID}` }
  return { error: `Could not attach the ${what}: ${err.message}` }
}

/** Keep `file` as it is: answers the name it was kept under, or why it was not. One past the bound is refused before it goes. */
async function keepBoxFile(file: File): Promise<{ name: string } | { error: string }> {
  if (file.size > files.maxBytes) return { error: `The file is larger than ${formatBytes(files.maxBytes)}` }
  // A dropped folder comes as a file too, one nothing can read: sent, it would fail as if OpenAgent were not there.
  if (!(await file.slice(0, 1).arrayBuffer().catch(() => undefined))) return { error: 'This is a folder, or a file that cannot be read' }
  if (file.size === 0) return { error: 'The file is empty' }
  try {
    const kept = await files.keep({ name: file.name, data: file })
    return kept.ok ? { name: kept.name } : { error: kept.error }
  } catch (err) {
    return keepFailed('file', err)
  }
}

/**
 * Keep the image `file`: answers the name it was kept under, or why it was not. One past the bounds
 * (too large, too many pixels) goes smaller first, as it would have to have it. A keep refused says why, in its words.
 */
async function keepBoxImage(file: File): Promise<{ name: string } | { error: string }> {
  let fitted: Blob
  try {
    fitted = await fit(file)
  } catch {
    return { error: 'The image could not be read' }
  }
  try {
    const kept = await images.keep(fitted)
    return kept.ok ? { name: kept.name } : { error: kept.error }
  } catch (err) {
    return keepFailed('image', err)
  }
}

/**
 * The image as it is kept: as it is when it fits its bounds (its bytes, its edges), else
 * drawn smaller until it does, a PNG while that fits and a JPEG past it.
 */
async function fit(file: File): Promise<Blob> {
  const { maxBytes, maxEdge } = images
  if (file.size <= maxBytes) {
    const size = await pixels(file).catch(() => undefined)
    if (size === undefined || Math.max(size.width, size.height) <= maxEdge) return file
  }
  const bitmap = await createImageBitmap(file)
  let scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height))
  for (;;) {
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const context = canvas.getContext('2d')!
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    for (const [as, quality] of [['image/png', undefined], ['image/jpeg', 0.9]] as const) {
      if (as === 'image/jpeg') {
        // A JPEG shows nothing through: what is transparent would be black, and black words on it gone.
        context.globalCompositeOperation = 'destination-over'
        context.fillStyle = '#fff'
        context.fillRect(0, 0, canvas.width, canvas.height)
      }
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, as, quality))
      if (blob && blob.size <= maxBytes) return blob
    }
    scale *= 0.75
  }
}

/** How many pixels wide and high the image is. */
async function pixels(file: File): Promise<{ width: number; height: number }> {
  const bitmap = await createImageBitmap(file)
  const size = { width: bitmap.width, height: bitmap.height }
  bitmap.close()
  return size
}
