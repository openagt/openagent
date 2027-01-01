import { useState } from 'react'
import { Dialog as BaseDialog } from '@base-ui/react/dialog'
import { FileText, FileX, ImageOff, Loader2, PanelRight, X } from 'lucide-react'
import { cn } from '../lib/utils.js'
import { formatBytes } from '../../src/format-bytes.js'
import { BACKDROP_CLASS } from './ui/dialog.js'

// The images a message goes with, as tiles: in a row above the box's text, and in the chat with
// the message they went with; and the images a call of the agent's read or made, in the call opened. The whole image fits its tile, on a dark ground whatever the theme,
// so a light screenshot keeps its edge. A click shows it large, over the page. The files a message
// goes with stand in the same row, a tile each, by their name and size; a click downloads one.

/** One tile's image, and what is under way with it. */
export interface Tile {
  key: string
  src: string
  /** It is still being kept: a spinner over it. */
  going?: boolean | undefined
  /** It could not be kept, or is not on this computer: said on it. */
  error?: string | undefined
  /** Its name, said under it when it is shown large: the file it was. */
  name?: string | undefined
  /** It is a file, not an image: its name, and its size when it is known. `src` is where it downloads, empty while it has none. */
  file?: { name: string; size?: number | undefined } | undefined
}

const TILE = 'relative size-[120px] shrink-0 overflow-hidden rounded-[10px]'

/** The tiles in a row, 8 apart; each with its X to take it out, when `onRemove` is given. */
export function ImageTiles({ tiles, onRemove, className }: { tiles: Tile[]; onRemove?: ((key: string) => void) | undefined; className?: string | undefined }) {
  const [shown, setShown] = useState<Tile | null>(null)
  if (tiles.length === 0) return null
  return (
    <>
      <ul aria-label={tiles.some(tile => tile.file) ? 'Attachments' : 'Images'} className={cn('flex gap-2 overflow-x-auto [scrollbar-width:none]', className)}>
        {tiles.map((tile, at) => (
          <li key={tile.key} className={cn(TILE, tile.file ? 'border border-border bg-muted' : 'bg-neutral-900', 'group/tile')}>
            {tile.file ? <TileFile tile={tile} file={tile.file} /> : <TileImage tile={tile} at={at} onOpen={() => setShown(tile)} />}
            {onRemove && (
              <button
                type="button"
                aria-label={tile.file ? `Remove ${tile.file.name}` : `Remove image ${at + 1}`}
                title="Remove"
                onClick={() => onRemove(tile.key)}
                // Shown while the pointer is on the tile or the keyboard on the X, and always to a finger.
                className="focus-ring absolute top-1.5 right-1.5 flex size-5 items-center justify-center rounded-full bg-black/70 text-white opacity-0 transition-opacity group-hover/tile:opacity-100 hover:bg-black focus-visible:opacity-100 pointer-coarse:opacity-100"
              >
                <X className="size-3" strokeWidth={2.5} aria-hidden />
              </button>
            )}
          </li>
        ))}
      </ul>
      <ImageViewer src={shown?.src} name={shown?.name} onClose={() => setShown(null)} />
    </>
  )
}

function TileImage({ tile, at, onOpen }: { tile: Tile; at: number; onOpen: () => void }) {
  const [broken, setBroken] = useState(false)
  const error = tile.error ?? (broken ? 'Not on this computer' : undefined)
  if (error !== undefined)
    return (
      <div role="img" aria-label={`Image ${at + 1}: ${error}`} title={error} className="flex size-full flex-col items-center justify-center gap-1.5 px-2 text-center text-xs leading-tight text-white opacity-70">
        <ImageOff className="size-4" aria-hidden />
        <span className="line-clamp-3">{error}</span>
      </div>
    )
  return (
    <button type="button" aria-label={tile.name !== undefined ? `Open ${tile.name}` : `Open image ${at + 1}`} onClick={onOpen} className="focus-ring block size-full cursor-zoom-in rounded-[10px]">
      <img src={tile.src} alt="" onError={() => setBroken(true)} draggable={false} className={cn('size-full object-contain', tile.going && 'opacity-60')} />
      {tile.going && (
        <span className="absolute inset-0 flex items-center justify-center text-white" aria-label="Uploading the image" role="status">
          <Loader2 className="size-5 animate-spin" aria-hidden />
        </span>
      )}
    </button>
  )
}

/** A file's tile: its name and its size, a link that downloads it once it is kept; why it could not be, where it could not. */
function TileFile({ tile, file }: { tile: Tile; file: NonNullable<Tile['file']> }) {
  const words = (
    <>
      {tile.error !== undefined ? <FileX className="size-5 shrink-0 text-muted-foreground" aria-hidden /> : <FileText className="size-5 shrink-0 text-muted-foreground" aria-hidden />}
      <span className="line-clamp-3 w-full text-xs leading-tight break-words">{file.name}</span>
      {tile.error !== undefined ? <span className="line-clamp-3 text-xs leading-tight text-muted-foreground">{tile.error}</span> : file.size !== undefined && <span className="text-xs text-muted-foreground">{formatBytes(file.size)}</span>}
      {tile.going && (
        <span className="absolute inset-0 flex items-center justify-center bg-muted/60" aria-label="Uploading the file" role="status">
          <Loader2 className="size-5 animate-spin" aria-hidden />
        </span>
      )}
    </>
  )
  const box = 'flex size-full flex-col items-center justify-center gap-1 rounded-[10px] px-2 text-center'
  if (tile.error !== undefined) return <div role="group" aria-label={`${file.name}: ${tile.error}`} title={tile.error} className={box}>{words}</div>
  if (tile.src === '' || tile.going) return <div role="group" aria-label={file.name} title={file.name} className={box}>{words}</div>
  return (
    <a href={tile.src} download={file.name} aria-label={`Download ${file.name}`} title={file.name} className={cn('focus-ring', box)}>
      {words}
    </a>
  )
}

/**
 * An image large, over the page, its name under it when it has one: its X, Esc or a click beside it
 * closes it. One that is a file the session's pane of files shows has a small button beside its name
 * (`onOpenFile`), as T3 Code's has: it opens the file there, as it is now, and closes the image.
 */
export function ImageViewer({ src, name, onOpenFile, onClose }: { src: string | undefined; name?: string | undefined; onOpenFile?: (() => void) | undefined; onClose: () => void }) {
  return (
    <BaseDialog.Root open={src !== undefined} onOpenChange={open => !open && onClose()}>
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className={cn(BACKDROP_CLASS, 'bg-black/80')} />
        <BaseDialog.Popup
          data-overlay="dialog"
          aria-label="Image"
          className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-3 p-12 outline-none transition-opacity duration-180 data-[ending-style]:opacity-0 data-[starting-style]:opacity-0"
          // A click beside the image, on the dim, closes it as a click on the backdrop would.
          onClick={event => event.target === event.currentTarget && onClose()}
        >
          {/* Laid on white: a drawing with no ground of its own (an SVG, a PNG see-through) reads on the dim as it does on a page. */}
          {src !== undefined && <img src={src} alt={name ?? ''} className={cn('max-w-full rounded-lg bg-white object-contain shadow-2xl', name !== undefined ? 'max-h-[calc(100%-2rem)]' : 'max-h-full')} />}
          {name !== undefined && (
            <span className="flex max-w-full shrink-0 items-center gap-1.5 text-sm text-white">
              <span className="min-w-0 truncate">{name}</span>
              {onOpenFile && (
                <button
                  type="button"
                  aria-label={`Open ${name} in the side panel`}
                  title="Open in the side panel"
                  onClick={() => {
                    onOpenFile()
                    onClose()
                  }}
                  className="focus-ring flex size-6 shrink-0 items-center justify-center rounded-md text-white opacity-70 hover:bg-white/10 hover:opacity-100"
                >
                  <PanelRight className="size-3.5" aria-hidden />
                </button>
              )}
            </span>
          )}
          <BaseDialog.Close aria-label="Close" title="Close (Esc)" className="focus-ring absolute top-4 right-4 flex size-9 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20">
            <X className="size-5" aria-hidden />
          </BaseDialog.Close>
        </BaseDialog.Popup>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  )
}

/**
 * An image file as a pane shows it, at a size that reads in the pane: as large as it is up to the
 * pane's width and `max-h-80`, on white, so a drawing with no ground of its own reads in either
 * theme. A click shows it large, its name under it.
 *
 * The picture is the whole of its press (`w-full`), and the press as wide as the picture
 * (`w-fit`, given by the pane): an image with no width of its own, an SVG with a viewBox and no
 * width or height as most are written, was drawn 0 by 0 in a press that took its width from it.
 * As wide as its press, it is drawn at the width the browser gives such an image, up to the
 * pane's; any other image at its own.
 */
export function FilePicture({ src, name, className }: { src: string; name: string; className?: string | undefined }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" title={`Open ${name}`} aria-label={`Open ${name}`} onClick={() => setOpen(true)} className={cn('focus-ring block max-w-full cursor-zoom-in rounded-md', className)}>
        <img src={src} alt={name} draggable={false} className="max-h-80 w-full max-w-full rounded-md bg-white object-contain ring-1 ring-hairline" />
      </button>
      <ImageViewer src={open ? src : undefined} name={name} onClose={() => setOpen(false)} />
    </>
  )
}
