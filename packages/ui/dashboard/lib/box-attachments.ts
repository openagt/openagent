import { useEffect, useRef, useState } from 'react'
import type { ModuleHost, OptionPlaces } from '../module/index.js'
import { useOptionsAt } from '../components/Places.js'
import { keepDraftAttachments, keptDraftAttachments } from './draft-handoff.js'
import { isKeptFile, keptFileName } from './attachments.js'
import { isUnreachable } from './rpc.js'

// What a message goes with: the images and the files dropped, pasted or picked into the box, each
// kept as soon as it is in the box by the module that keeps its kind (`composer.images`,
// `composer.files`), and named in the message by the name it was kept under. An image the agent
// reads goes as an image; any other file, a PDF, a Zip, a picture of a kind it does not read, as a
// file. The box shows each at once, an image from the file itself while it goes, a file by its name
// and size. With no module that keeps files, a box takes images only; with none for images either, nothing.

/** Where a box's images are kept: the first module's `composer.images`, with its host. */
export interface ImageStore {
  option: OptionPlaces['composer.images']
  host: ModuleHost
}

/** Where a box's files are kept: the first module's `composer.files`, with its host. */
export interface FileStore {
  option: OptionPlaces['composer.files']
  host: ModuleHost
}

/** The keepers of a box's images and files, either absent where no module keeps that kind. */
export interface AttachmentStores {
  images: ImageStore | undefined
  files: FileStore | undefined
}

/** The images' keeper, wherever a box is drawn; none when no module keeps them. */
export function useImageStore(): ImageStore | undefined {
  return useOptionsAt('composer.images', undefined)[0]
}

/** The files' keeper, wherever a box is drawn; none when no module keeps them. */
export function useFileStore(): FileStore | undefined {
  return useOptionsAt('composer.files', undefined)[0]
}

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

/** Whether `file` is an image the store keeps. */
export function isBoxImage(file: File, store: ImageStore): boolean {
  return store.option.types.includes(file.type)
}

/**
 * The files among what was dropped or pasted. A paste that carries words too (a copied page or
 * document, with a picture of itself beside them) is the words': only a paste of files alone is taken.
 */
export function droppedFiles(data: DataTransfer | null, { pasted = false }: { pasted?: boolean } = {}): File[] {
  if (!data) return []
  if (pasted && data.types.includes('text/plain')) return []
  return Array.from(data.files)
}

let made = 0
const freshKey = (): string => `attachment-${(made += 1)}`

/** An image or a file the box holds again, kept already: shown from the store's copy. None when no module keeps its kind. */
export function keptAttachment(name: string, stores: AttachmentStores): BoxAttachment | undefined {
  if (isKeptFile(name)) return stores.files ? { key: freshKey(), src: stores.files.option.src(name), name, file: { name: keptFileName(name) } } : undefined
  return stores.images ? { key: freshKey(), src: stores.images.option.src(name), name } : undefined
}

/** The names a box's images and files were kept under, in their order. */
export function attachmentNames(attachments: readonly BoxAttachment[]): string[] {
  return attachments.flatMap(one => (one.name !== undefined ? [one.name] : []))
}

/** What the box's images and files hold a send for, in words; none when they hold none. */
export function attachmentsHold(attachments: readonly BoxAttachment[]): string | undefined {
  if (attachments.some(one => one.error !== undefined)) return attachments.some(one => one.error !== undefined && one.file === undefined) ? 'Remove the image that could not be kept' : 'Remove the file that could not be kept'
  if (attachments.some(one => one.name === undefined)) return attachments.some(one => one.name === undefined && one.file === undefined) ? 'The images are still being kept' : 'The files are still being kept'
  return undefined
}

/** Whether a box takes `file`, and as what: an image its store keeps, else any file where a store keeps files, else an image to refuse in words. */
function takenAs(file: File, stores: AttachmentStores): 'image' | 'file' | undefined {
  if (stores.images && isBoxImage(file, stores.images)) return 'image'
  if (stores.files) return 'file'
  return stores.images && file.type.startsWith('image/') ? 'image' : undefined
}

/**
 * The images and files of the box `draftKey` names: those it was left with, kept with its draft
 * across a reload; what drops, pastes and picks add, each kept at once; and what takes them out.
 */
export function useBoxAttachments(draftKey: string | undefined, stores: AttachmentStores) {
  const [attachments, setAttachments] = useState<BoxAttachment[]>(() => (draftKey !== undefined ? keptDraftAttachments(draftKey).flatMap(name => keptAttachment(name, stores) ?? []) : []))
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
    /**
     * Add `files`, as many of each kind as one message goes with: answers how many were left out
     * for that, and how many no module here keeps.
     */
    add(files: File[]): { past: number; refused: number } {
      const count = (kind: 'image' | 'file') => latest.current.filter(one => (one.file !== undefined) === (kind === 'file')).length
      const room = { image: Math.max(0, (stores.images?.option.perMessage ?? 0) - count('image')), file: Math.max(0, (stores.files?.option.perMessage ?? 0) - count('file')) }
      let past = 0
      let refused = 0
      const taken: { file: File; attachment: BoxAttachment; as: 'image' | 'file' }[] = []
      for (const file of files) {
        const as = takenAs(file, stores)
        if (as === undefined) refused += 1
        else if (room[as] === 0) past += 1
        else {
          room[as] -= 1
          taken.push({ file, as, attachment: as === 'image' ? { key: freshKey(), src: URL.createObjectURL(file) } : { key: freshKey(), src: '', file: { name: file.name, size: file.size } } })
        }
      }
      setAttachments(current => [...current, ...taken.map(one => one.attachment)])
      for (const { file, as, attachment } of taken) {
        if (as === 'image') void keepBoxImage(file, stores.images!).then(kept => update(attachment.key, 'name' in kept ? { name: kept.name } : { error: kept.error }))
        else void keepBoxFile(file, stores.files!).then(kept => update(attachment.key, 'name' in kept ? { name: kept.name, src: stores.files!.option.src(kept.name) } : { error: kept.error }))
      }
      return { past, refused }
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
      setAttachments(current => [...names.flatMap(name => keptAttachment(name, stores) ?? []), ...current])
    },
  }
}

/** Let go of the file a tile shows, when it was read in this browser. */
function release(attachment: BoxAttachment): void {
  if (attachment.src.startsWith('blob:')) URL.revokeObjectURL(attachment.src)
}

/** Why a keep that threw did not keep, in words: only a call that never reached OpenAgent is OpenAgent's absence; one it refused says why. */
function keepFailed(what: 'image' | 'file', err: unknown): { error: string } {
  if (isUnreachable(err) || !(err instanceof Error)) return { error: `The ${what} could not be kept: is OpenAgent running?` }
  return { error: `The ${what} could not be kept: ${err.message}` }
}

/** Keep `file` in `store` as it is: answers the name it was kept under, or why it was not. One past the store's bound is refused before it goes. */
async function keepBoxFile(file: File, store: FileStore): Promise<{ name: string } | { error: string }> {
  if (file.size > store.option.maxBytes) return { error: `The file is larger than ${store.option.maxSize}` }
  if (file.size === 0) return { error: 'The file is empty' }
  try {
    const kept = await store.option.keep(store.host, { name: file.name, data: file })
    return kept.ok ? { name: kept.name } : { error: kept.error }
  } catch (err) {
    return keepFailed('file', err)
  }
}

/**
 * Keep `file` in `store`: answers the name it was kept under, or why it was not. An image past the
 * store's bounds (too large, too many pixels) goes smaller first, as it would have to have it; a
 * kind it does not keep at all is refused. A keep refused says why, in the store's words.
 */
async function keepBoxImage(file: File, store: ImageStore): Promise<{ name: string } | { error: string }> {
  if (!isBoxImage(file, store)) return { error: `${file.type.replace('image/', '').toUpperCase() || 'This file'} is not an image the agent reads: ${store.option.kinds}` }
  let fitted: { type: string; data: string }
  try {
    fitted = await fit(file, store.option)
  } catch {
    return { error: 'The image could not be read' }
  }
  try {
    const kept = await store.option.keep(store.host, fitted)
    return kept.ok ? { name: kept.name } : { error: kept.error }
  } catch (err) {
    return keepFailed('image', err)
  }
}

/** The file's bytes as base64, the way a call carries them. */
async function base64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let text = ''
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000))
  return btoa(text)
}

/**
 * The image as the store keeps it: as it is when it fits its bounds (its bytes, its edges), else
 * drawn smaller until it does, a PNG while that fits and a JPEG past it.
 */
async function fit(file: File, { maxBytes, maxEdge }: Pick<ImageStore['option'], 'maxBytes' | 'maxEdge'>): Promise<{ type: string; data: string }> {
  const type = file.type
  if (file.size <= maxBytes) {
    const size = await pixels(file).catch(() => undefined)
    if (size === undefined || Math.max(size.width, size.height) <= maxEdge) return { type, data: await base64(file) }
  }
  const bitmap = await createImageBitmap(file)
  let scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height))
  for (;;) {
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    for (const [as, quality] of [['image/png', undefined], ['image/jpeg', 0.9]] as const) {
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, as, quality))
      if (blob && blob.size <= maxBytes) return { type: as, data: await base64(blob) }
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
