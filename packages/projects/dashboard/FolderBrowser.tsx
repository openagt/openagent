import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { CornerLeftUp, Folder, FolderGit2, FolderOpen, X } from 'lucide-react'
import { CodeWords, BACKDROP_CLASS, Button, cn, Combobox, DIALOG_POPUP_CLASS, MENU_ITEM_CLASS, isUnreachable, useAction, useLoaded, useModuleHost } from '@openagt/ui/module'
import type { Browsed } from '../src/browse-folder.js'
import { addFolderToSearch, browseFolder } from './calls.js'

// The dashboard's own folder browser (#2818), as T3 Code's: a field that holds a path, starting at
// the home folder, the folders there listed under it, and a press that takes the folder the field
// names. It is where the system's folder dialog used to open, on the screen of the computer
// OpenAgent runs on: slow, unlike the page, and out of sight of a browser on another computer.
//
// What is typed after the last separator filters the folders; hidden ones show once it starts with
// a dot. A press on a row, or Enter on it, goes into the folder, or, where the browser picks
// repositories, takes a folder that holds one. With no row highlighted Enter takes the folder in
// the field; Ctrl/⌘+Enter takes it whatever is highlighted. On a phone a press on a row and the
// press at the field do all of it.

/** Where the browser opens: the home folder. */
export const HOME_PATH = '~/'

/** The most rows listed: what is typed narrows the rest. */
const SHOWN = 300

type Listing = Extract<Browsed, { ok: true }>

/** A row: the folder above, or a folder in the one listed. */
type Entry = { value: string; label: string; path: string; repo: boolean; up?: true }

/** What is typed, as the folder it names and the start of a name in it: `~/code/sh` is `~/code/` and `sh`. */
export function splitTyped(typed: string): { folder: string; name: string } {
  const cut = Math.max(typed.lastIndexOf('/'), typed.lastIndexOf('\\'))
  if (cut < 0) return typed === '~' ? { folder: '~', name: '' } : { folder: HOME_PATH, name: typed }
  return { folder: typed.slice(0, cut + 1), name: typed.slice(cut + 1) }
}

/**
 * What Tab makes of the start of a name, as a shell's does: the whole name of the one folder that starts so (`whole`),
 * or as much as all of those that do have in common. None when that adds nothing.
 */
export function completed(name: string, folders: readonly string[]): { name: string; whole: boolean } | undefined {
  const starting = name === '' ? [] : folders.filter(one => one.toLowerCase().startsWith(name.toLowerCase()))
  const [first, ...others] = starting
  if (first === undefined) return undefined
  if (others.length === 0) return { name: first, whole: true }
  const letters = [...first]
  let shared = 0
  while (shared < letters.length && others.every(one => [...one][shared]?.toLowerCase() === letters[shared]!.toLowerCase())) shared++
  const common = letters.slice(0, shared).join('')
  return common.length > name.length ? { name: common, whole: false } : undefined
}

/** A folder's path as the field holds it: the home folder written `~`, a separator at its end, so its folders are listed. */
function typedFor(path: string, listing: Pick<Listing, 'home' | 'separator'>): string {
  const { home, separator } = listing
  const shown = path === home ? '~' : path.startsWith(home + separator) ? `~${path.slice(home.length)}` : path
  return shown.endsWith(separator) ? shown : shown + separator
}

/** The press's key, as this computer names it. */
const MOD = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl'

export function FolderBrowser({
  typed,
  onTyped,
  press,
  pickRepos = false,
  refuseTop = false,
  busy = false,
  error,
  escape,
  onChoose,
}: {
  /** What the field holds: kept by the dialog, so an add that failed returns to the folder it was on. */
  typed: string
  onTyped: (typed: string) => void
  /** The press that takes the folder in the field, named for what it does: "Add", "Search this folder". */
  press: string
  /** A press on a folder that holds a repository takes it, as the press at the field does, rather than going into it. */
  pickRepos?: boolean
  /** The home folder and the top of the disk are not taken, unless a repository is in them: a project's folder becomes one. */
  refuseTop?: boolean
  /** The folder taken is on its way: the press waits. */
  busy?: boolean
  /** Why the folder taken was refused. */
  error?: string | null | undefined
  /** What Escape does, as the keys at the foot say it. */
  escape: 'back' | 'close'
  /** The folder taken, its whole path. */
  onChoose: (folder: string) => void
}) {
  const host = useModuleHost()
  const { folder, name } = splitTyped(typed)
  // Each answer says which folder it lists: the one before stays in place while the next is read.
  const loaded = useLoaded<{ folder: string; answer: Browsed } | null>(
    () =>
      browseFolder(host, folder).then(
        answer => ({ folder, answer }),
        (err: unknown) => {
          // OpenAgent not reached: the read is made again until it is, and the page's banner says so meanwhile.
          if (isUnreachable(err)) throw err
          return { folder, answer: { ok: false as const, error: err instanceof Error ? err.message : 'Could not read the folder.' } }
        },
      ),
    null,
    [folder],
    'previous',
  )
  const listing = loaded?.answer.ok ? loaded.answer : null
  const current = loaded?.folder === folder
  const inputRef = useRef<HTMLInputElement>(null)
  const highlighted = useRef<Entry | undefined>(undefined)
  useEffect(() => inputRef.current?.focus(), [])

  const entries = useMemo<Entry[]>(() => {
    if (!listing) return []
    const typedName = name.toLowerCase()
    const shown = listing.folders.filter(one => (name.startsWith('.') || !one.name.startsWith('.')) && one.name.toLowerCase().includes(typedName))
    // A name that starts with what is typed first, as a path's completion reads.
    shown.sort((a, b) => Number(!a.name.toLowerCase().startsWith(typedName)) - Number(!b.name.toLowerCase().startsWith(typedName)))
    const rows: Entry[] = shown.slice(0, SHOWN).map(one => ({ value: one.path, label: one.name, path: one.path, repo: one.repo }))
    return listing.parent !== undefined && !name ? [{ value: `up:${listing.parent}`, label: '..', path: listing.parent, repo: false, up: true }, ...rows] : rows
  }, [listing, name])
  const more = listing ? listing.folders.filter(one => (name.startsWith('.') || !one.name.startsWith('.')) && one.name.toLowerCase().includes(name.toLowerCase())).length - SHOWN : 0

  // The folder the field names: the one listed, or one in it typed whole.
  const named = !listing || !current ? undefined : !name ? { path: listing.path, refused: listing.refused } : listing.folders.find(one => one.name === name)
  const refused = refuseTop && named && 'refused' in named ? named.refused : undefined
  const target = named && !refused ? named.path : undefined

  const go = (path: string) => {
    if (listing) onTyped(typedFor(path, listing))
    inputRef.current?.focus()
  }
  const choose = () => {
    if (target !== undefined && !busy) onChoose(target)
  }
  const pick = (entry: Entry | null) => {
    if (!entry) return
    if (pickRepos && entry.repo && !entry.up) onChoose(entry.path)
    else go(entry.path)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement> & { preventBaseUIHandler?: () => void }) => {
    if (event.nativeEvent.isComposing) return
    // Held with Shift, they select what is typed, as in any field: Base UI would mark the first row, or the last.
    if (event.shiftKey && (event.key === 'Home' || event.key === 'End')) return event.preventBaseUIHandler?.()
    if (event.key === 'Tab' && !event.shiftKey && listing && current) {
      const more = completed(name, listing.folders.map(one => one.name))
      // Nothing to complete: Tab goes on to the press, as anywhere.
      if (!more) return
      event.preventDefault()
      event.preventBaseUIHandler?.()
      onTyped(`${folder}${more.name}${more.whole ? listing.separator : ''}`)
      return
    }
    if (event.key !== 'Enter') return
    if (!(event.metaKey || event.ctrlKey) && highlighted.current !== undefined) return
    event.preventDefault()
    event.preventBaseUIHandler?.()
    choose()
  }

  const problem = loaded && !loaded.answer.ok ? loaded.answer.error : (error ?? refused)
  return (
    <Combobox.Root<Entry>
      inline
      open
      items={entries}
      filteredItems={entries}
      value={null}
      isItemEqualToValue={(a, b) => a.value === b.value}
      itemToStringLabel={entry => entry.label}
      inputValue={typed}
      onInputValueChange={(value, details) => {
        if (details.reason === 'input-change' || details.reason === 'input-clear') onTyped(value)
      }}
      onItemHighlighted={entry => (highlighted.current = entry)}
      onValueChange={pick}
    >
      <div className="flex items-center gap-2 border-b border-hairline py-2 pr-2 pl-4">
        <FolderOpen className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <Combobox.Input
          ref={inputRef}
          aria-label="Folder"
          placeholder={HOME_PATH}
          spellCheck={false}
          autoCapitalize="none"
          autoCorrect="off"
          onKeyDown={onKeyDown}
          className="h-8 w-full min-w-0 bg-transparent font-mono text-sm outline-none placeholder:text-muted-foreground"
        />
        <Button type="button" size="sm" loading={busy} disabled={target === undefined} onClick={choose}>
          {press}
        </Button>
      </div>
      {problem && <p role={error ? 'alert' : undefined} className={cn('border-b border-hairline px-4 py-2 text-xs', loaded && !loaded.answer.ok ? 'text-danger' : error ? 'text-danger' : 'text-muted-foreground')}><CodeWords text={problem} /></p>}
      <div className="max-h-[min(24rem,calc(100dvh-14rem))] overflow-y-auto overscroll-contain p-1.5">
        {loaded === null ? (
          <p role="status" className="px-2 py-1.5 text-sm text-muted-foreground">
            Reading the folder…
          </p>
        ) : (
          listing && <Combobox.Empty className="px-2 py-1.5 text-sm text-muted-foreground empty:hidden">{name ? 'No folder by that name.' : 'No folders here.'}</Combobox.Empty>
        )}
        <Combobox.List>
          {(entry: Entry) => {
            const Icon = entry.up ? CornerLeftUp : entry.repo ? FolderGit2 : Folder
            return (
              <Combobox.Item key={entry.value} value={entry} className={cn(MENU_ITEM_CLASS, 'gap-3')}>
                <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0 flex-1 truncate">{entry.label}</span>
                {entry.repo && <span className="shrink-0 text-xs text-muted-foreground">Git repo</span>}
              </Combobox.Item>
            )
          }}
        </Combobox.List>
        {more > 0 && <p className="px-2 py-1.5 text-xs text-muted-foreground">Type to see the other {more}.</p>}
      </div>
      <div className="flex gap-4 border-t border-hairline px-4 py-2 text-xs text-muted-foreground max-md:hidden">
        <span>
          <Kbd>↑</Kbd> <Kbd>↓</Kbd> move
        </span>
        <span>
          <Kbd>Tab</Kbd> complete
        </span>
        <span>
          <Kbd>Enter</Kbd> open
        </span>
        <span>
          <Kbd>{MOD}</Kbd> <Kbd>Enter</Kbd> {press.toLowerCase()}
        </span>
        <span>
          <Kbd>Esc</Kbd> {escape}
        </span>
      </div>
    </Combobox.Root>
  )
}

/** A key, as the browser's foot names it. */
function Kbd({ children }: { children: string }) {
  return <kbd className="rounded-sm border border-border px-1 font-mono text-xs">{children}</kbd>
}

/**
 * "Search another folder…", in the project picker's list and in Settings › Repos: the folder
 * browser in a dialog of its own, the folder taken joining those the picker finds repos in.
 */
export function SearchFolderDialog({ opener, onAdded, onClose }: { opener: RefObject<HTMLElement | null>; onAdded: () => void; onClose: () => void }) {
  const host = useModuleHost()
  const [typed, setTyped] = useState(HOME_PATH)
  const { busy, error, run } = useAction()
  useEffect(() => () => opener.current?.focus(), [opener])
  const add = async (folder: string) => {
    const outcome = await run(() => addFolderToSearch(host, folder), 'Could not reach OpenAgent.')
    if (!outcome.ok) return
    onAdded()
    onClose()
  }
  return createPortal(
    <div
      className="fixed inset-0 z-50"
      onKeyDown={event => {
        if (event.key !== 'Escape') return
        event.preventDefault()
        event.stopPropagation()
        onClose()
      }}
    >
      <div className={BACKDROP_CLASS} onClick={onClose} />
      <div role="dialog" data-overlay="dialog" aria-modal="true" aria-label="Search another folder" className={cn(DIALOG_POPUP_CLASS, 'overflow-hidden md:top-24 md:max-h-[calc(100dvh-8rem)] md:w-[min(34rem,calc(100vw-2rem))] md:translate-y-0 md:p-0! max-md:px-0! max-md:pt-0!')}>
        <div className="flex items-center gap-2 border-b border-hairline py-1.5 pr-2 pl-4">
          <span className="flex-1 text-sm font-medium">Search another folder</span>
          <Button type="button" variant="ghost" size="icon-bar" aria-label="Close" onClick={onClose}>
            <X className="size-4" aria-hidden />
          </Button>
        </div>
        <FolderBrowser typed={typed} onTyped={setTyped} press="Search this folder" busy={busy} error={error} escape="close" onChoose={folder => void add(folder)} />
      </div>
    </div>,
    document.body,
  )
}
