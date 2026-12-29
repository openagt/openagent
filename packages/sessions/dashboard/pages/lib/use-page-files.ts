import { useEffect, useRef, useState, type RefObject } from 'react'
import { droppedFiles } from './box-attachments.js'
import { overlayOpen, typedInto } from '@openagt/ui/module'

/**
 * Give the message box `box` the files dropped or pasted anywhere on the page (#3233), `add` unset
 * while it takes none. Outside the box, a paste into another text field stays that field's, and
 * nothing is taken while something is open over the page. Answers whether files that would go to
 * the box are dragged over the page.
 */
export function usePageFiles(box: RefObject<HTMLElement | null>, add: ((files: File[]) => void) | undefined): boolean {
  const [dragging, setDragging] = useState(false)
  // What is dragged started on this page: Chrome says an image of the page carries files too.
  const ownDrag = useRef(false)
  useEffect(() => {
    const inBox = (event: Event) => event.target instanceof Node && box.current?.contains(event.target) === true
    const taker = (event: Event) => (inBox(event) || !overlayOpen() ? add : undefined)

    const onPaste = (event: ClipboardEvent) => {
      if (!inBox(event) && typedInto(event.target)) return
      const files = droppedFiles(event.clipboardData, { pasted: true })
      const take = taker(event)
      if (files.length === 0 || !take) return
      event.preventDefault()
      event.stopPropagation()
      take(files)
    }

    const carriesFiles = (event: DragEvent) => event.dataTransfer?.types.includes('Files') === true && (inBox(event) || !ownDrag.current)
    const onDragStart = () => void (ownDrag.current = true)
    const onDragEnd = () => void (ownDrag.current = false)
    const onDragOver = (event: DragEvent) => {
      const takes = carriesFiles(event) && taker(event) !== undefined
      setDragging(takes)
      if (!carriesFiles(event)) return
      // Also where they are not taken: left to the browser, a dropped file opens in place of the dashboard.
      event.preventDefault()
      event.dataTransfer!.dropEffect = takes ? 'copy' : 'none'
    }
    const onDragLeave = (event: DragEvent) => {
      // Out of the window: between two elements of the page, it names the one entered.
      if (!event.relatedTarget) setDragging(false)
    }
    const onDrop = (event: DragEvent) => {
      setDragging(false)
      const carried = carriesFiles(event)
      ownDrag.current = false
      if (!carried) return
      // A file is never dropped into the text.
      event.preventDefault()
      event.stopPropagation()
      const files = droppedFiles(event.dataTransfer)
      if (files.length > 0) taker(event)?.(files)
    }

    // In the capture phase, before the text editor takes them.
    const listening = new AbortController()
    const options = { capture: true, signal: listening.signal }
    window.addEventListener('paste', onPaste, options)
    window.addEventListener('dragstart', onDragStart, options)
    window.addEventListener('dragend', onDragEnd, options)
    window.addEventListener('dragover', onDragOver, options)
    window.addEventListener('dragleave', onDragLeave, options)
    window.addEventListener('drop', onDrop, options)
    return () => listening.abort()
  })
  return dragging
}
