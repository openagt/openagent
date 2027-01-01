import { useMemo, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import { Check, ChevronRight, Search } from 'lucide-react'
import { ContextMenu, ContextMenuTrigger, DropdownMenuContent, FileIcon, MiddleCut, DropdownMenuItem, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, Input, cn, treeRow } from '@openagt/ui/module'
import type { UiContext } from '@openagt/sessions/parts'

// The Files pane's tree (#492): a lazy, collapsible tree built from the flat list of paths, with
// "Filter files…" over it. As in Claude Code on the web: one click on a file opens it as a
// preview, a double click keeps it open, and a right click opens a menu that attaches it to the
// next session's Context or copies its path or its name.
//
// Folders are native `<details>`: open/closed state, keyboard operation and the disclosure
// semantics come from the browser; a folder's contents exist only while it is open (see Folder).

type TreeNode = {
  name: string
  path: string
  dirs: Map<string, TreeNode>
  files: string[]
}

/** Build a nested tree from repo-relative paths like `src/dashboard/foo.ts`. */
function buildTree(paths: string[]): TreeNode {
  const root: TreeNode = { name: '', path: '', dirs: new Map(), files: [] }
  for (const p of paths) {
    const parts = p.split('/')
    let node = root
    for (let i = 0; i < parts.length - 1; i++) {
      const seg = parts[i]!
      const childPath = node.path ? `${node.path}/${seg}` : seg
      let child = node.dirs.get(seg)
      if (!child) {
        child = { name: seg, path: childPath, dirs: new Map(), files: [] }
        node.dirs.set(seg, child)
      }
      node = child
    }
    node.files.push(p)
  }
  return root
}

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name)

/**
 * A folder row. Its contents are built only while it is open: a closed folder costs one row however
 * much lies under it, so the pane opens as fast on a large repository as on a small one, and a
 * re-render of the page does not walk every file of the repository.
 */
function Folder({ name, note, title, opened, children }: { name: string; note?: string | undefined; title?: string | undefined; /** It is open when first drawn. */ opened: boolean; children: () => ReactNode }) {
  const [open, setOpen] = useState(opened)
  return (
    <details className="group" open={open} onToggle={e => setOpen(e.currentTarget.open)}>
      <summary className={cn(treeRow, 'cursor-pointer list-none')} title={title}>
        <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground group-open:rotate-90" />
        <span className="truncate">{name}</span>
        {note !== undefined && <span className="ml-auto shrink-0 pl-2 text-xs text-muted-foreground tabular-nums">{note}</span>}
      </summary>
      {open && <div className="ml-3">{children()}</div>}
    </details>
  )
}

/** Put text on the clipboard; a page the browser refuses it to copies nothing. */
const copy = (text: string) => void navigator.clipboard?.writeText(text).catch(() => {})

/**
 * The keys that open a right-click menu, Shift+F10 and the Menu key, open the focused row's: Base
 * UI's menu opens on the pointer's right click only, which left the Context out of the keyboard's reach.
 */
function openMenuByKey(event: KeyboardEvent<HTMLButtonElement>) {
  if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return
  event.preventDefault()
  const row = event.currentTarget.getBoundingClientRect()
  event.currentTarget.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: row.left + 24, clientY: row.bottom }))
}

/** A file row: one click opens it as a preview, a double click keeps it, a right click opens its menu. */
function FileRow({ path, shown, attached, onOpen, onAttach }: {
  path: string
  shown: boolean
  attached: boolean
  onOpen: (path: string, keep: boolean) => void
  onAttach: (path: string) => void
}) {
  const name = path.slice(path.lastIndexOf('/') + 1)
  return (
    <ContextMenu>
      <ContextMenuTrigger
        render={
          <button
            type="button"
            title={path}
            onClick={() => onOpen(path, false)}
            onDoubleClick={() => onOpen(path, true)}
            onKeyDown={openMenuByKey}
            className={cn(treeRow, shown && 'bg-accent')}
          />
        }
      >
        {/* As wide as a folder's chevron, so a file's name lines up with its folder's. */}
        <FileIcon path={path} />
        <span className="flex min-w-0 flex-1">
          <MiddleCut text={name} />
        </span>
        {attached && <Check aria-label="Attached as context" className="size-3.5 shrink-0 text-primary" />}
      </ContextMenuTrigger>
      <DropdownMenuContent className="min-w-[11rem]">
        <DropdownMenuItem onClick={() => onAttach(path)}>{attached ? 'Remove from context' : 'Attach as context'}</DropdownMenuItem>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>Copy</DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="min-w-[9rem]">
            <DropdownMenuItem onClick={() => copy(path)}>Relative path</DropdownMenuItem>
            <DropdownMenuItem onClick={() => copy(name)}>Filename</DropdownMenuItem>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      </DropdownMenuContent>
    </ContextMenu>
  )
}

/** How many files a search may find for their folders to open by themselves: more rows than these are slow to draw at each letter typed. */
const OPEN_AT_MOST = 300

export function FileTree({ files, first, last, caption, shown, context, filter, onOpen }: {
  files: string[]
  /** The top folder drawn before the others, which follow by name: the project's, over its copies. */
  first?: string | undefined
  /** The top folder drawn after the others, with a note beside its name and a title saying what it is: the session's scratch folder, with the disk it takes. */
  last?: { name: string; note?: string | undefined; title?: string | undefined } | undefined
  /** Where a session's files were read from, said over the tree. */
  caption?: string | undefined
  /** The file the pane shows: its row is lit. */
  shown?: string | undefined
  context: UiContext
  /** "Filter files…", for the pane's search to put the cursor in. */
  filter?: RefObject<HTMLInputElement | null>
  onOpen: (path: string, keep: boolean) => void
}) {
  const [query, setQuery] = useState('')
  // A search narrows to matching files (and the folders on their way), so the tree is usable
  // on a large repo without scrolling. Empty query shows everything.
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return q ? files.filter(f => f.toLowerCase().includes(q)) : files
  }, [files, query])
  const tree = useMemo(() => buildTree(visible), [visible])
  // What a search found is seen at once, its folders open; of very many, only the folders, as with no search.
  const found = query.trim() !== '' && visible.length <= OPEN_AT_MOST
  /** Where a folder is drawn among its own: the top's first one before, its last one after, the rest by name. */
  const place = (node: TreeNode, dir: TreeNode): number => (node !== tree ? 0 : dir.name === first ? -1 : dir.name === last?.name ? 1 : 0)

  const renderNode = (node: TreeNode) => (
    <>
      {[...node.dirs.values()].sort((a, b) => place(node, a) - place(node, b) || byName(a, b)).map(dir => (
        <Folder key={`${found} ${dir.path}`} opened={found} name={dir.name} {...(node === tree && dir.name === last?.name ? { note: last.note, title: last.title } : {})}>
          {() => renderNode(dir)}
        </Folder>
      ))}
      {[...node.files]
        .sort((a, b) => a.localeCompare(b))
        .map(path => (
          <FileRow key={path} path={path} shown={path === shown} attached={context.files.has(path)} onOpen={onOpen} onAttach={context.toggle} />
        ))}
    </>
  )

  return (
    <div className="flex min-h-0 flex-auto flex-col px-2 pb-2">
      <div className="relative my-2">
        <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input ref={filter} type="search" value={query} onChange={e => setQuery(e.target.value)} name="filter-files" data-own-escape placeholder="Filter files…" aria-label="Filter files" className="h-8 pl-8 text-sm" />
      </div>
      {caption && (
        <p className="flex px-2 pb-1 text-xs text-muted-foreground" title={caption}>
          <MiddleCut text={caption} />
        </p>
      )}
      {/* A query with zero hits used to render an empty pane, which reads as broken (#948). */}
      {query.trim() && visible.length === 0 ? (
        <p className="px-2 py-2 text-xs text-muted-foreground">No files match &ldquo;{query.trim()}&rdquo;.</p>
      ) : (
        <>
          {query.trim() && (
            <p className="px-2 pb-1 text-xs text-muted-foreground">
              {visible.length} of {files.length} files
            </p>
          )}
          <div className="min-h-0 w-full flex-auto overflow-y-auto">{renderNode(tree)}</div>
        </>
      )}
    </div>
  )
}
