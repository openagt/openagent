import { forwardRef, useEffect, useImperativeHandle, useState } from 'react'
import { cn, MENU_SURFACE_CLASS, PathCut } from '@openagt/ui/module'

// The floating command/reference menu (#470) the `/` and `@` triggers open. A shadcn-style
// popover surface driven imperatively by @tiptap/suggestion (which owns positioning), so it
// is a plain list here: arrow keys move, Enter/Tab pick, and items may carry a group header.
// It reads as a listbox to assistive tech (#948): options carry ids the editor's
// aria-activedescendant points at, since focus never leaves the contenteditable.
//
// It is as wide as the box around it (`suggestion.ts` gives that one its width, and keeps it on
// the screen). A row too long for it gives up its label, never its hint: a hint cut to "fi…"
// says nothing. A file's path gives up its folders before its name, as a path does everywhere,
// so two files of one folder never read alike.
export interface SuggestionItem {
  id: string
  label: string
  hint?: string | undefined
  /** Optional section header; consecutive items with the same group render under one label. */
  group?: string | undefined
  /** Hover text, for an item whose label and hint don't say where its output lands (#698). */
  title?: string | undefined
  /** The path the label ends with, for a file: what is cut as a path. */
  path?: string | undefined
}

export interface SuggestionListProps {
  items: SuggestionItem[]
  command: (item: SuggestionItem) => void
  /** Shown when there are no items on a fresh trigger (nothing typed yet) — an empty source
   *  (projects/files not loaded, or none exist) otherwise looks like the feature is broken. */
  emptyNote?: string | undefined
  /** The highlighted option's DOM id, for the editor's aria-activedescendant (#948). */
  onActiveChange?: ((id: string | null) => void) | undefined
}

export interface SuggestionListRef {
  onKeyDown: (event: KeyboardEvent) => boolean
}

/** The DOM id for an option row; unique within the one menu that can be open at a time. */
function optionDomId(index: number): string {
  return `prompt-suggestion-option-${index}`
}

export const SuggestionList = forwardRef<SuggestionListRef, SuggestionListProps>(function SuggestionList(
  { items, command, emptyNote, onActiveChange },
  ref,
) {
  const [selected, setSelected] = useState(0)

  // Reset the highlight whenever the filtered list changes so it never points past the end.
  useEffect(() => setSelected(0), [items])

  // Mirror the highlight out for aria-activedescendant on the editor.
  useEffect(() => {
    onActiveChange?.(items.length > 0 ? optionDomId(selected) : null)
  }, [items, selected, onActiveChange])

  useImperativeHandle(ref, () => ({
    onKeyDown: event => {
      if (items.length === 0) return false
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        const next = (selected + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
        setSelected(next)
        // The list is as tall as eight rows and `/` has many more: it scrolls to the row, its group's name with the first of one.
        document.getElementById(optionDomId(next))?.parentElement?.scrollIntoView({ block: 'nearest' })
        return true
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        const item = items[selected]
        if (item) command(item)
        return true
      }
      return false
    },
  }))

  if (items.length === 0) {
    // Only rendered when the trigger has an emptyNote and nothing was typed yet (suggestion.ts
    // hides the portal otherwise), so a mistyped query still just closes the menu.
    return (
      <div role="status" className={cn("p-2 text-sm text-muted-foreground", MENU_SURFACE_CLASS)}>
        {emptyNote ?? 'No matches'}
      </div>
    )
  }

  return (
    <div role="listbox" aria-label="Suggestions" className={cn("max-h-72 overflow-y-auto p-1.5 text-sm", MENU_SURFACE_CLASS)}>
      {items.map((item, i) => (
        <div key={item.id} className="scroll-my-1.5">
          {item.group && (i === 0 || items[i - 1]?.group !== item.group) && (
            <div className="px-2 py-1.5 text-xs font-semibold text-muted-foreground">
              {item.group}
            </div>
          )}
          <button
            type="button"
            id={optionDomId(i)}
            role="option"
            aria-selected={i === selected}
            // A path cut to fit is whole on a hover.
            {...(item.title ? { title: item.title } : item.path !== undefined ? { title: item.label } : {})}
            onMouseDown={e => {
              e.preventDefault()
              command(item)
            }}
            // The pointer picks the row it moves to, never the one the arrow keys scrolled under it as it rests.
            onMouseMove={() => setSelected(i)}
            className={cn(
              'flex w-full items-center gap-2 rounded px-2 py-1.5 text-left',
              i === selected ? 'bg-accent text-accent-foreground' : 'hover:bg-accent/60',
            )}
          >
            {item.path !== undefined && item.label.endsWith(item.path) ? (
              <span className="flex min-w-0 font-medium">
                <span className="shrink-0">{item.label.slice(0, item.label.length - item.path.length)}</span>
                <PathCut path={item.path} />
              </span>
            ) : (
              <span className="min-w-0 truncate font-medium">{item.label}</span>
            )}
            {item.hint && <span className="ml-auto shrink-0 text-xs text-muted-foreground">{item.hint}</span>}
          </button>
        </div>
      ))}
    </div>
  )
})
