import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { ArrowLeft, Check, Cloud, FolderGit2, FolderOpen, FolderSearch, Github, Layers, Link2, Plus, Search, Sparkles } from 'lucide-react'
import {
  RailTip,
  BACKDROP_CLASS,
  Button,
  cn,
  DIALOG_POPUP_CLASS,
  Input,
  projectsChanged,
  Combobox,
  Facts,
  MENU_ITEM_CLASS,
  PICKER_SEARCH_CLASS,
  MenuMark,
  MiddleCut,
  ProjectMark,
  useBoxMenu,
  useLoaded,
  useModuleHost,
  useOptionsAt,
  useProjectLabel,
  useProjects,
  type ProjectSummary,
  type ModuleHost,
  type UiComposerControlProps,
  type UiHost,
  type UiSidebarProjectProps,
  type UiWhereRepo,
} from '@openagt/ui/module'
import { addressOfRemote, typedRepository } from '@openagt/hooks/repository-address'
import type { ReposRead } from '../src/server.js'
import { addFolderToSearch, newProject, readRepos } from './calls.js'
import { AddProjectPanel } from './AddProjectPanel.js'

/** How many repos the list shows before a search: the search reaches the rest. */
export const REPOS_SHOWN = 20

/** How soon the list asks again while repos are still being looked for: on this computer, or at the git hosts. */
export const ASK_AGAIN_MS = 2000

/** The most rows a search lists. */
const SEARCH_SHOWN = 200

/** A row of the list: none, a project, a repo that is not one yet (on this computer, or at a git host), or the address typed, to add. */
interface Row {
  value: string
  label: string
  /** Under the label, muted: a repo's address, or its folder when it has none. */
  detail?: ReactNode
  pick: { kind: 'none' } | { kind: 'project'; project: ProjectSummary } | { kind: 'repo'; path: string } | { kind: 'where'; address: string } | { kind: 'address'; typed: string }
  /** What the search matches besides the label. */
  search: string
}

/** A type, not an interface: the combobox takes a group as a record of any fields. */
type Group = {
  value: string
  label?: string
  items: Row[]
}

/**
 * A repo's address as the list says it: its host and path, as a browser shows a page's
 * (`github.com/vikejs/vike`), whether git reaches it over https or ssh.
 */
export function shownAddress(url: string): string {
  return url
    .replace(/^[a-z+]+:\/\//i, '')
    .replace(/^[^@/]+@/, '')
    .replace(/^([^/:]+):(?!\d+\/)/, '$1/')
    .replace(/\.git$/, '')
    .replace(/\/$/, '')
}

/** Under a repo's name: its address at its host, or its folder when it has no remote or its remote is a folder too. */
export function repoDetail(repo: { path: string; url?: string | undefined }): string {
  return repo.url && addressOfRemote(repo.url) ? shownAddress(repo.url) : repo.path
}

const sameRow = (a: Row, b: Row): boolean => a.value === b.value

const matches = (row: Row, query: string): boolean => `${row.label}\n${row.search}`.toLowerCase().includes(query)

/**
 * The groups the list shows for a search: the first row (no project), the projects, then each
 * module's repos (`composer.where`) under its own heading: the repos on this computer that are not
 * projects (this module's), and those a module's accounts reach. With nothing typed, only the first
 * {@link REPOS_SHOWN} repos of each; a search finds any of them, by name, folder or address. A
 * group with nothing that matches is not listed. Typed as a repository's address that no row has,
 * one more row offers to add it: cloned here and made a project, as the Add-by-address way did.
 */
function pickerGroups(none: Row | null, projects: readonly Row[], where: readonly Group[], typed: string): Group[] {
  const query = typed.trim().toLowerCase()
  const kept = (rows: readonly Row[], most: number) => (query ? rows.filter(row => matches(row, query)) : rows).slice(0, most)
  const address = typedRepository(typed)?.address
  const known = address !== undefined && [...projects, ...where.flatMap(group => group.items)].some(row => row.search.toLowerCase().includes(address))
  const add: Row[] = address !== undefined && !known ? [{ value: `address:${address}`, label: `Add ${address}`, detail: 'Cloned to this computer, as a project', pick: { kind: 'address', typed: typed.trim() }, search: '' }] : []
  const groups: Group[] = [
    { value: 'none', items: none ? kept([none], 1) : [] },
    { value: 'projects', label: 'Projects', items: kept(projects, SEARCH_SHOWN) },
    ...where.map(group => ({ ...group, items: kept(group.items, query ? SEARCH_SHOWN : REPOS_SHOWN) })),
    { value: 'address', items: add },
  ]
  return groups.filter(group => group.items.length > 0)
}

/** What a module's repos (`composer.where`) answered: its heading, its repos, and whether it is still reading or could not. */
interface WhereRead {
  key: string
  label: string
  /** What is said while it is still reading. */
  loadingWords: string
  repos: UiWhereRepo[]
  loading: boolean
  unreached?: string
  /** What the person can do to have more listed. */
  hint?: string
}

/** A project's state as a dot: red when a module says something is wrong there (#1500); not for what one press brings up, a folder behind main (his ask, 2026-11-27). */
export function ProjectDot({ project }: { project: ProjectSummary }) {
  return <span aria-hidden className={cn('h-2 w-2 shrink-0 rounded-full', project.errors?.some(e => !e.fixed) ? 'bg-danger' : 'bg-primary')} />
}

/** A project's name, after the folders that tell it from another of the same name, muted, so the names line up. */
function ProjectName({ name, label }: { name: string; label: string }) {
  const folders = label.endsWith(name) ? label.slice(0, -name.length) : ''
  return (
    <span className="block truncate">
      {folders && <span className="text-muted-foreground">{folders}</span>}
      {folders ? name : label}
    </span>
  )
}

/** A project's words: its name, and under it what is wrong with it, or what the modules note of it, else its repository's address. */
function ProjectWords({ project, label, address }: { project: ProjectSummary; label: string; /** Say its repository's address where nothing else is said: the box's list, where its rows have the room. */ address?: boolean }) {
  return (
    <span className="min-w-0 flex-1 leading-5">
      <ProjectName name={project.label ?? project.name} label={label} />
      {/* What the person has to fix there, in words: the project's own page carries the detail. What one press there
          brings up (a folder behind main) is said quietly, as a note is: nothing is wrong with the project. */}
      {project.errors?.map(e => (
        <span key={e.id} data-line2 title={e.message} className={cn('block truncate text-xs leading-4', e.fixed ? 'text-muted-foreground' : 'text-danger')}>
          {e.title}
        </span>
      ))}
      {/* Nothing wrong: what the modules note under its name (why its data stays on this machine). */}
      {!project.errors?.length &&
        project.notes?.map(note => (
          <span key={note.id} data-line2 className="block truncate text-xs leading-4 text-muted-foreground">
            {note.words}
          </span>
        ))}
      {address && !project.errors?.length && !project.notes?.length && project.remote && (
        <span data-line2 className="block truncate text-xs leading-4 text-muted-foreground">
          {project.remote}
        </span>
      )}
    </span>
  )
}

/**
 * What a module's repo says after its name: one on this computer its own words; one only at an
 * address whether only some can see it, that it is not on this computer, and why it is listed.
 */
function detailOf(repo: UiWhereRepo): ReactNode {
  if (repo.folder !== undefined) return repo.detail
  return <Facts facts={[repo.private ? 'Private' : undefined, 'Not on this computer', repo.why]} />
}

/**
 * The repos every module offers (`composer.where`): read as the list is drawn, each time it opens
 * or `again` changes, and again shortly while it is open and one is still being read. A module
 * whose read fails lists nothing, and says it could not be read.
 */
export function useWhere(open: boolean, again: number, known: ReadonlySet<string>): WhereRead[] {
  const where = useOptionsAt('composer.where', undefined)
  const [read, setRead] = useState<WhereRead[]>([])
  const [more, setMore] = useState(0)
  // Read as the list is drawn, so the crawl that finds this computer's repos has run by the time it opens.
  useEffect(() => {
    if (where.length === 0) return
    let live = true
    void Promise.all(
      where.map(async ({ option, host }): Promise<WhereRead> => {
        const key = `${option.package}/${option.id}`
        const loadingWords = option.loadingWords ?? `${option.label}: still being read…`
        try {
          const answer = await option.repos(host)
          return { key, label: option.label, loadingWords, repos: answer.repos, loading: answer.loading === true, ...(answer.unreached !== undefined ? { unreached: answer.unreached } : {}), ...(answer.hint !== undefined ? { hint: answer.hint } : {}) }
        } catch {
          return { key, label: option.label, loadingWords, repos: [], loading: false, unreached: `${option.label} could not be read: its repos are not listed.` }
        }
      }),
    ).then(answers => live && setRead(answers))
    return () => {
      live = false
    }
  }, [open, where, again, more])
  useEffect(() => {
    if (!open || !read.some(one => one.loading)) return
    const timer = setTimeout(() => setMore(n => n + 1), ASK_AGAIN_MS)
    return () => clearTimeout(timer)
  }, [open, read])
  // A repository here already, as a repo or a project, is listed once: by its folder.
  const here = new Set([...known, ...read.flatMap(one => one.repos.flatMap(repo => (repo.folder !== undefined && repo.address !== undefined ? [repo.address.toLowerCase()] : [])))])
  return read.map(one => ({ ...one, repos: one.repos.filter(repo => repo.folder !== undefined || repo.address === undefined || !here.has(repo.address.toLowerCase())) }))
}

/** This computer's repos that are not projects yet, as the list shows a module's (`composer.where`): each by its folder. */
export async function reposHere(host: UiHost): Promise<{ repos: UiWhereRepo[]; loading: boolean }> {
  const read = await readRepos(host as unknown as ModuleHost)
  return {
    repos: read.repos.map(repo => {
      const address = repo.url ? addressOfRemote(repo.url) : undefined
      return { folder: repo.path, label: repo.name, detail: repoDetail(repo), ...(address !== undefined ? { address } : {}) }
    }),
    loading: read.loading,
  }
}

/** What no project means where the list is: its words, and `agent` where the agent picks the project (Rom's words "Any projects", 11-28). */
interface NoneRow {
  label: string
  tip: string
  /** Its row in the list, where it says more than the button: its words and a line under them. */
  row?: { label: string; detail: string }
  agent?: boolean
}

/**
 * Where a session works, as a list picks it — no project, one of the projects, any repo on this
 * computer, or one a module's accounts reach (`composer.where`) — for the sidebar's select and the
 * box's menu alike. A repo that is not a project is asked the trust question for its folder, and
 * on a yes it is a project (a sticky repo) and picked. The repos are read when the list is drawn,
 * so the crawl that finds them has run by the time it is opened, and again each time it opens.
 */
export function useProjectChoices({ open, typed, none, picked, onPick, reposOnly = false }: { open: boolean; typed: string; none: NoneRow; picked: string | null; onPick: (projectId: string | null) => void; /** Only what could be a project: the rail's "Add a project". */ reposOnly?: boolean }) {
  const host = useModuleHost()
  const projects = useProjects()
  const label = useProjectLabel()
  const [adding, setAdding] = useState<{ folder: string } | { address: string } | { dialog: true } | null>(null)
  // The folder just added, and what was picked then, until the projects read again have it: then it
  // is picked, however late that is, unless another pick was made meanwhile, which stays. The panel
  // says it was added until it closes itself or Done closes it, whether the pick came yet or not.
  const [added, setAdded] = useState<{ path: string; over: string | null } | null>(null)
  const [folderError, setFolderError] = useState<string | null>(null)
  // Read again after a folder is added: the crawl has looked in it by then.
  const [folders, setFolders] = useState(0)
  // What this computer can do (a folder dialog), and the projects' addresses, which a module's repo at one is not listed under.
  const here = useLoaded<ReposRead | null>(() => readRepos(host).catch(() => null), null, [open, folders])
  const known = useMemo(() => new Set(here?.projects ?? []), [here])
  const where = useWhere(open, folders, known)

  useEffect(() => {
    if (added === null) return
    if (picked !== added.over) return setAdded(null)
    const project = projects.find(p => p.path === added.path)
    if (!project) return
    setAdded(null)
    onPick(project.id)
  }, [added, picked, projects, onPick])

  const NONE: Row = useMemo(
    () => ({ value: 'none', label: none.row?.label ?? none.label, ...(none.row ? { detail: none.row.detail } : {}), pick: { kind: 'none' }, search: '' }),
    [none.label, none.row?.label, none.row?.detail],
  )
  const projectRows = useMemo<Row[]>(() => projects.map(p => ({ value: `project:${p.id}`, label: p.label ?? label(p.id, p.name), pick: { kind: 'project', project: p }, search: p.path })), [projects, label])
  // A folder here is added as it is; one only at an address is cloned, as an address typed is.
  const whereGroups = useMemo<Group[]>(
    () =>
      where.map(one => ({
        value: `where:${one.key}`,
        label: one.label,
        items: one.repos.map(
          (repo): Row => ({
            value: repo.folder !== undefined ? `repo:${repo.folder}` : `where:${repo.address}`,
            label: repo.label,
            ...(detailOf(repo) !== undefined ? { detail: detailOf(repo) } : {}),
            pick: repo.folder !== undefined ? { kind: 'repo', path: repo.folder } : { kind: 'where', address: repo.address ?? '' },
            search: `${repo.folder ?? ''}\n${repo.address ?? ''}\n${repo.detail ?? ''}`,
          }),
        ),
      })),
    [where],
  )
  // "Add a project" lists only what could be one; a search for one added already finds it, said so, and opens it.
  const addedRows = useMemo<Row[]>(() => projectRows.map(row => ({ ...row, detail: 'Added already' })), [projectRows])
  const groups = reposOnly ? pickerGroups(null, typed.trim() ? addedRows : [], whereGroups, typed) : pickerGroups(NONE, projectRows, whereGroups, typed)
  const current = picked === null ? NONE : (projectRows.find(row => row.value === `project:${picked}`) ?? { value: `project:${picked}`, label: '', pick: { kind: 'none' }, search: '' })

  const addFolder = async () => {
    setFolderError(null)
    const outcome = await addFolderToSearch(host).catch(() => ({ ok: false as const, error: 'Could not reach the daemon.' }))
    if (!outcome.ok) setFolderError(outcome.error)
    else if (outcome.added) setFolders(k => k + 1)
  }
  const pickRow = (row: Row | null) => {
    if (!row) return
    if (row.pick.kind === 'none') onPick(null)
    else if (row.pick.kind === 'project') onPick(row.pick.project.id)
    else if (row.pick.kind === 'repo') setAdding({ folder: row.pick.path })
    else if (row.pick.kind === 'where') setAdding({ address: row.pick.address })
    else setAdding({ address: row.pick.typed })
  }
  /** The panel that makes a repo a project, while one is being added: given back the focus to `opener` as it closes. */
  const panel = (opener: RefObject<HTMLElement | null>) =>
    adding !== null && (
      <AddProjectPanel
        {...('folder' in adding ? { folder: adding.folder } : 'address' in adding ? { address: adding.address } : {})}
        opener={opener}
        onAdded={path => setAdded({ path, over: picked })}
        onClose={() => setAdding(null)}
      />
    )
  return {
    groups,
    current,
    where,
    here,
    folderError,
    addFolder,
    pickRow,
    addProject: () => setAdding({ dialog: true }),
    /** Add one by an address the person types in the panel. */
    addByAddress: () => setAdding({ address: '' }),
    /** A folder made a project another way (a new project): picked once the projects read again have it. */
    madeProject: (path: string) => setAdded({ path, over: picked }),
    /** The panel that makes a repo a project is open. */
    adding: adding !== null,
    panel,
  }
}

type Choices = ReturnType<typeof useProjectChoices>

/** A row's mark, as the list leads it with: a project's own (its logo, or its letters on its colour), else what it is. */
function RowMark({ row, none, marks }: { row: Row; none: NoneRow; /** The box's list: a project's mark; the sidebar's: its state's dot. */ marks: boolean }) {
  const icon =
    row.pick.kind === 'address' ? <Plus className="size-3.5" aria-hidden /> : row.pick.kind === 'none' ? none.agent ? <Sparkles className="size-3.5" aria-hidden /> : <Layers className="size-3.5" aria-hidden /> : row.pick.kind === 'repo' ? <FolderGit2 className="size-3.5" aria-hidden /> : row.pick.kind === 'where' ? <Cloud className="size-3.5" aria-hidden /> : null
  if (marks) return <MenuMark className="h-auto self-start pt-px">{row.pick.kind === 'project' ? <ProjectMark project={{ ...row.pick.project, name: row.label }} className="size-[1.375rem]" /> : <ProjectMark className="size-[1.375rem]">{icon}</ProjectMark>}</MenuMark>
  if (row.pick.kind === 'project')
    // The dot in a box the size of the other rows' icons, so every row's name starts at one edge.
    return (
      <MenuMark className="w-3.5 justify-center">
        <ProjectDot project={row.pick.project} />
      </MenuMark>
    )
  return <MenuMark className="text-muted-foreground">{icon}</MenuMark>
}

/** The list's groups and rows, and what it says of the repos still being read, as both looks draw them. */
function ChoiceRows({ choices, none, typed, marks, empty = 'No project or repo by that name.' }: { choices: Choices; none: NoneRow; typed: string; marks: boolean; /** What an empty search says. */ empty?: string }) {
  return (
    <>
      <Combobox.Empty className="px-2 py-1.5 text-xs text-muted-foreground empty:hidden">{empty}</Combobox.Empty>
      <Combobox.List>
        {(group: Group) => (
          <Combobox.Group key={group.value} items={group.items}>
            {group.label && (
              <Combobox.GroupLabel className={marks ? 'px-2 pt-3 pb-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase' : 'px-2 pt-2 pb-1 text-xs font-normal text-muted-foreground'}>{group.label}</Combobox.GroupLabel>
            )}
            <Combobox.Collection>
              {(row: Row) => (
                <Combobox.Item key={row.value} value={row} className={cn(MENU_ITEM_CLASS, marks && 'gap-3 has-[[data-line2]]:items-start')}>
                  {/* Each row leads with its own mark; the pick is the tick at the row's end. */}
                  <RowMark row={row} none={none} marks={marks} />
                  {row.pick.kind === 'project' ? (
                    <ProjectWords project={row.pick.project} label={row.label} address={marks} />
                  ) : (
                    <span className="min-w-0 flex-1 leading-5">
                      <span className="block truncate">{row.label}</span>
                      {row.detail && (
                        <span data-line2 className="flex min-w-0 text-xs leading-4 text-muted-foreground" {...(row.pick.kind === 'repo' && typeof row.detail === 'string' ? { title: row.detail } : {})}>
                          {/* A repo's path on one line, cut in its middle: where it starts and the folder it ends in show, and
                              the whole of it is in the title and said to a screen reader. The agent's pick says what it does
                              whole, over two lines where it needs them. */}
                          {row.pick.kind === 'repo' && typeof row.detail === 'string' ? <MiddleCut text={row.detail} /> : row.pick.kind === 'none' ? <span className="min-w-0">{row.detail}</span> : <span className="min-w-0 truncate">{row.detail}</span>}
                        </span>
                      )}
                    </span>
                  )}
                  {row.value === choices.current.value && (
                    <MenuMark>
                      <Check className="size-3.5" aria-hidden />
                    </MenuMark>
                  )}
                </Combobox.Item>
              )}
            </Combobox.Collection>
          </Combobox.Group>
        )}
      </Combobox.List>
      {choices.where.map(one =>
        one.loading ? (
          <p key={one.key} role="status" className="px-2 py-1.5 text-xs text-muted-foreground">
            {one.loadingWords}
          </p>
        ) : !typed.trim() && one.repos.length > REPOS_SHOWN ? (
          <p key={one.key} className="px-2 py-1.5 text-xs text-muted-foreground">
            Search to see more of the {one.repos.length} repos.
          </p>
        ) : one.unreached || one.hint ? (
          <p key={one.key} className="px-2 py-1.5 text-xs text-muted-foreground">
            {one.unreached ?? one.hint}
          </p>
        ) : null,
      )}
    </>
  )
}

/** The search over the list. */
function ChoiceSearch({ className }: { className?: string }) {
  return (
    <div className={cn(PICKER_SEARCH_CLASS, className)}>
      <Search className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      <Combobox.Input aria-label="Search projects and repos" placeholder="Search, or paste a GitHub address" className="h-5 w-full min-w-0 bg-transparent text-sm outline-none placeholder:text-muted-foreground" />
    </div>
  )
}

/** "Search another folder…", where this computer has a folder dialog, and what it could not do. */
function AddFolder({ choices }: { choices: Choices }) {
  if (!choices.here?.canAddFolder) return null
  return (
    <>
      <button type="button" onClick={() => void choices.addFolder()} className={cn(MENU_ITEM_CLASS, 'w-full text-muted-foreground')}>
        <FolderSearch className="h-3.5 w-3.5 shrink-0" aria-hidden />
        <span>Search another folder…</span>
      </button>
      {choices.folderError && <p className="px-2 py-1.5 text-xs text-danger">{choices.folderError}</p>}
    </>
  )
}

/**
 * The projects' rail's "Add a project" (`sidebar.project`): its "+", which opens {@link AddProjectDialog}.
 * The project added is shown.
 */
export function SidebarProject({ onAdded }: UiSidebarProjectProps) {
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  return (
    <>
      {/* As the rail's presses, as wide as it, its square in the middle, and as Discord's "Add a server" (his ask, 12-02): a white disc with a plus on a dark square, green under the pointer. */}
      <RailTip label="Add a project">
        <button
          ref={triggerRef}
          type="button"
          aria-label="Add a project"
          aria-haspopup="dialog"
          {...(open ? { 'data-popup-open': '' } : {})}
          onClick={() => setOpen(true)}
          className="group/press focus-ring flex w-full justify-center rounded-lg outline-none"
        >
          <span className="flex size-10 items-center justify-center rounded-lg bg-muted transition-colors group-hover/press:bg-success group-data-[popup-open]/press:bg-success">
            {/* The "+" is cut out of its disc: the tile's colour shows through it. On the lit tile the disc is white in light too, as dark's always is (his pick): a dark disc on the green read as a second colour. */}
            <span className="flex size-5 items-center justify-center rounded-full bg-foreground text-muted transition-colors group-hover/press:bg-background group-hover/press:text-success group-data-[popup-open]/press:bg-background group-data-[popup-open]/press:text-success dark:group-hover/press:bg-foreground dark:group-data-[popup-open]/press:bg-foreground">
              <Plus className="size-3.5" strokeWidth={3} aria-hidden />
            </span>
          </span>
        </button>
      </RailTip>
      {open && (
        <AddProjectDialog
          opener={triggerRef}
          onAdded={id => {
            setOpen(false)
            onAdded(id)
          }}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  )
}

/** Where a project can start from, the dialog's first list. */
type Source = 'github' | 'url' | 'folder' | 'new'

const SOURCES: { source: Source; label: string; detail: string; Icon: typeof Plus }[] = [
  { source: 'github', label: 'GitHub repository', detail: 'Your repos, and the accounts shared with you', Icon: Github },
  { source: 'url', label: 'Git URL', detail: 'Clone from any address', Icon: Link2 },
  { source: 'folder', label: 'Folder on this machine', detail: 'Code that\u2019s already here', Icon: FolderOpen },
  { source: 'new', label: 'New project', detail: 'An empty repo from a name', Icon: Plus },
]

/** The group of this computer's own repos (the projects module's `composer.where`). */
const HERE = 'where:@openagt/projects/this-computer'

/** One row of the dialog: where to start from, or a repo that could be a project. */
type DialogRow = { value: string; label: string; source?: Source; row?: Row }
type DialogGroup = { value: string; label?: string; items: DialogRow[] }

const asDialog = (groups: readonly Group[]): DialogGroup[] => groups.map(group => ({ value: group.value, ...(group.label ? { label: group.label } : {}), items: group.items.map(row => ({ value: row.value, label: row.label, row })) }))

/**
 * "Add a project", over the page, as the mock he and Rom picked (2026-11-27) and T3 Code's: a search
 * of the repos that could be a project, or a GitHub address pasted, over "Start from": a GitHub
 * repository, a Git URL, a folder on this machine, or a new project from a name. Each repo picked is
 * asked the trust question, made a project, and the dialog closes on it. The arrows move, Enter
 * picks, Escape steps back, then closes.
 */
export function AddProjectDialog({ opener, onAdded, onClose }: { opener: RefObject<HTMLElement | null>; onAdded: (projectId: string) => void; onClose: () => void }) {
  const host = useModuleHost()
  const [view, setView] = useState<'start' | 'github' | 'folder' | 'new'>('start')
  const [typed, setTyped] = useState('')
  const [name, setName] = useState('')
  const [making, setMaking] = useState<{ busy: boolean; error?: string }>({ busy: false })
  const none: NoneRow = { label: 'Add a project', tip: 'Add a project' }
  const choices = useProjectChoices({ open: true, typed, none, picked: null, onPick: id => id !== null && onAdded(id), reposOnly: true })
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => inputRef.current?.focus(), [view])
  useEffect(() => () => opener.current?.focus(), [opener])

  // "Folder on this machine" lists folders: each by its path, where the lists that mix them with a host's repos say its address (#2817).
  const repoGroups =
    view === 'folder'
      ? choices.groups.filter(group => group.value === HERE).map(group => ({ ...group, label: 'Folders with a Git repo', items: group.items.map(row => (row.pick.kind === 'repo' ? { ...row, detail: row.pick.path } : row)) }))
      : choices.groups.filter(group => view !== 'github' || group.value !== HERE)
  const groups: DialogGroup[] =
    view === 'start' && !typed.trim() ? [{ value: 'sources', label: 'Start from', items: SOURCES.map(one => ({ value: `source:${one.source}`, label: one.label, source: one.source })) }] : asDialog(repoGroups)
  const back = () => {
    setTyped('')
    setView('start')
  }
  const pick = (item: DialogRow | null) => {
    if (!item) return
    if (item.row) return choices.pickRow(item.row)
    if (item.source === 'url') return choices.addByAddress()
    if (item.source) setView(item.source)
  }
  const make = async (event: FormEvent) => {
    event.preventDefault()
    setMaking({ busy: true })
    const made = await newProject(host, name).catch(() => ({ ok: false as const, error: 'Could not reach the daemon.' }))
    if (!made.ok) return setMaking({ busy: false, error: made.error })
    projectsChanged({ added: true })
    if (made.path) choices.madeProject(made.path)
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || choices.adding) return
    event.preventDefault()
    event.stopPropagation()
    if (view === 'start') onClose()
    else back()
  }
  const title = view === 'github' ? 'GitHub repository' : view === 'folder' ? 'Folder on this machine' : view === 'new' ? 'New project' : undefined

  return (
    <>
      {!choices.adding &&
        createPortal(
          <div className="fixed inset-0 z-50" onKeyDown={onKeyDown}>
            <div className={BACKDROP_CLASS} onClick={onClose} />
            {/* Its top stays where it opened, as the jump palette's does: a list that gets shorter as the person types does not move the field they type in. */}
            <div role="dialog" data-overlay="dialog" aria-modal="true" aria-label="Add a project" className={cn(DIALOG_POPUP_CLASS, 'overflow-hidden md:top-24 md:max-h-[calc(100dvh-8rem)] md:w-[min(34rem,calc(100vw-2rem))] md:translate-y-0 md:p-0! max-md:px-0! max-md:pt-0!')}>
              {title && (
                <div className="flex items-center gap-2 border-b border-hairline px-2 py-1.5">
                  <Button type="button" variant="ghost" size="icon-bar" aria-label="Back" onClick={back}>
                    <ArrowLeft className="size-4" aria-hidden />
                  </Button>
                  <span className="text-sm font-medium">{title}</span>
                </div>
              )}
              {view === 'new' ? (
                <form onSubmit={event => void make(event)} className="flex flex-col gap-3 p-4">
                  <label htmlFor="new-project-name" className="text-sm text-muted-foreground">
                    Its name. OpenAgent makes an empty repository in <span className="font-mono text-xs">~/projects/{name.trim() || 'name'}</span>.
                  </label>
                  <Input id="new-project-name" ref={inputRef} value={name} onChange={event => setName(event.target.value)} placeholder="my-app" spellCheck={false} autoCapitalize="none" autoCorrect="off" disabled={making.busy} />
                  {making.error && <p className="text-sm text-danger">{making.error}</p>}
                  <div className="flex justify-end gap-2">
                    <Button type="button" variant="ghost" onClick={back}>
                      Back
                    </Button>
                    <Button type="submit" disabled={making.busy || !name.trim()}>
                      {making.busy ? 'Making it…' : 'Make the project'}
                    </Button>
                  </div>
                </form>
              ) : (
                <Combobox.Root<DialogRow>
                  inline
                  open
                  items={groups}
                  filteredItems={groups}
                  value={null}
                  isItemEqualToValue={(a, b) => a.value === b.value}
                  itemToStringLabel={item => item.label}
                  autoHighlight
                  inputValue={typed}
                  onInputValueChange={setTyped}
                  onValueChange={pick}
                >
                  <div className="flex items-center gap-2 border-b border-hairline px-4 py-3">
                    <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                    <Combobox.Input ref={inputRef} aria-label={view === 'folder' ? 'Search folders' : 'Search repos'} placeholder={view === 'folder' ? 'Search the folders on this machine' : 'Search, or paste a GitHub address\u2026'} className="h-6 w-full min-w-0 bg-transparent text-sm outline-none placeholder:text-muted-foreground" />
                  </div>
                  <div className="max-h-[min(24rem,calc(100dvh-12rem))] overflow-y-auto overscroll-contain p-1.5">
                    <Combobox.Empty className="px-2 py-1.5 text-sm text-muted-foreground empty:hidden">{view === 'folder' ? 'No folder by that name.' : 'No repo by that name. Paste its address to add it.'}</Combobox.Empty>
                    <Combobox.List>
                      {(group: DialogGroup) => (
                        <Combobox.Group key={group.value} items={group.items}>
                          {group.label && <Combobox.GroupLabel className="px-2 pt-2 pb-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">{group.label}</Combobox.GroupLabel>}
                          <Combobox.Collection>
                            {(item: DialogRow) => {
                              const source = item.source && SOURCES.find(one => one.source === item.source)
                              const detail = source ? source.detail : item.row?.detail
                              const Icon = source?.Icon ?? (item.row?.pick.kind === 'repo' ? FolderGit2 : item.row?.pick.kind === 'address' ? Plus : Cloud)
                              return (
                                <Combobox.Item key={item.value} value={item} className={cn(MENU_ITEM_CLASS, 'gap-3 py-2')}>
                                  <span className="flex size-8 shrink-0 items-center justify-center rounded-md border border-hairline bg-muted text-muted-foreground">
                                    <Icon className="size-4" aria-hidden />
                                  </span>
                                  <span className="min-w-0 flex-1 leading-5">
                                    <span className="block truncate">{item.label}</span>
                                    {detail && (
                                      <span data-line2 className="flex min-w-0 text-xs leading-4 text-muted-foreground">
                                        {item.row?.pick.kind === 'repo' && typeof detail === 'string' ? <MiddleCut text={detail} /> : <span className="min-w-0 truncate">{detail}</span>}
                                      </span>
                                    )}
                                  </span>
                                </Combobox.Item>
                              )
                            }}
                          </Combobox.Collection>
                        </Combobox.Group>
                      )}
                    </Combobox.List>
                    {view !== 'start' &&
                      choices.where
                        .filter(one => (view === 'folder' ? `where:${one.key}` === HERE : `where:${one.key}` !== HERE))
                        .map(one => (one.loading ? <p key={one.key} role="status" className="px-2 py-1.5 text-xs text-muted-foreground">{one.loadingWords}</p> : one.unreached || one.hint ? <p key={one.key} className="px-2 py-1.5 text-xs text-muted-foreground">{one.unreached ?? one.hint}</p> : null))}
                  </div>
                  {/* Under the list, not at its end: any folder can be picked, however many are listed. */}
                  {view === 'folder' && (
                    <div className="border-t border-hairline p-1.5">
                      <button type="button" onClick={() => choices.addProject()} className={cn(MENU_ITEM_CLASS, 'w-full gap-3 text-muted-foreground')}>
                        <FolderOpen className="size-4 shrink-0" aria-hidden />
                        <span>Choose a folder…</span>
                      </button>
                      <AddFolder choices={choices} />
                    </div>
                  )}
                  <div className="flex gap-4 border-t border-hairline px-4 py-2 text-xs text-muted-foreground max-md:hidden">
                    <span>
                      <Kbd>↑</Kbd> <Kbd>↓</Kbd> move
                    </span>
                    <span>
                      <Kbd>Enter</Kbd> pick
                    </span>
                    <span>
                      <Kbd>Esc</Kbd> {view === 'start' ? 'close' : 'back'}
                    </span>
                  </div>
                </Combobox.Root>
              )}
            </div>
          </div>,
          document.body,
        )}
      {choices.panel(opener)}
    </>
  )
}

/** A key, as the dialog's foot names it. */
function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="rounded-sm border border-border px-1 font-mono text-xs">{children}</kbd>
}

/**
 * Where the next session works, as the left column of the box's menu (his pick A, 2026-11-27): the
 * search, the agent's pick, the projects, the repos that could be one (on this computer, and those
 * a module's accounts reach), "Add a project…" and "Search another folder…". The list is the menu's
 * own, there whenever the menu is open; a pick of a project closes the menu, and one of a repo asks
 * the trust question first.
 */
export function ProjectList({ none, picked, onPick }: { none: NoneRow; picked: string | null; onPick: (projectId: string | null) => void }) {
  const menu = useBoxMenu()
  const [typed, setTyped] = useState('')
  const [adding, setAdding] = useState(false)
  useEffect(() => {
    if (!menu.open) setTyped('')
  }, [menu.open])
  const choices = useProjectChoices({
    open: menu.open,
    typed,
    none,
    picked,
    onPick: id => {
      menu.close()
      onPick(id)
    },
  })
  return (
    <>
      <Combobox.Root<Row>
        inline
        open={menu.open}
        items={choices.groups}
        filteredItems={choices.groups}
        value={choices.current}
        isItemEqualToValue={sameRow}
        itemToStringLabel={row => row.label}
        autoHighlight
        inputValue={typed}
        onInputValueChange={setTyped}
        onValueChange={row => {
          // A repo is asked the trust question in a dialog of its own, over the page: the menu shuts first.
          if (row && row.pick.kind !== 'none' && row.pick.kind !== 'project') menu.close()
          choices.pickRow(row)
        }}
      >
        <ChoiceSearch className="m-2 h-9 rounded-lg border border-border px-3" />
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-1.5 pb-1.5">
          <ChoiceRows choices={choices} none={none} typed={typed} marks />
        </div>
      </Combobox.Root>
      <div className="border-t border-hairline p-1.5">
        <button
          type="button"
          onClick={() => {
            menu.close()
            setAdding(true)
          }}
          className={cn(MENU_ITEM_CLASS, 'w-full gap-3 text-muted-foreground')}
        >
          <ProjectMark className="size-[1.375rem] text-success">
            <Plus className="size-3.5" aria-hidden />
          </ProjectMark>
          <span>Add a project…</span>
        </button>
        <AddFolder choices={choices} />
      </div>
      {choices.panel(menu.button)}
      {/* The rail's "Add a project" dialog: the project added is the session's. */}
      {adding && (
        <AddProjectDialog
          opener={menu.button}
          onAdded={id => {
            setAdding(false)
            onPick(id)
          }}
          onClose={() => setAdding(false)}
        />
      )}
    </>
  )
}

/**
 * The projects module's part of the box's menu (`composer.control` at `project`): where the next
 * session works, a pick moving the launcher to that project, or to none (the agent picks), with
 * what is typed. A session keeps where it works: its box's button says it. A profile is for any
 * project: it has none.
 */
export function ProjectControl({ in: box, projectId, pickProject }: UiComposerControlProps) {
  const projects = useProjects()
  const label = useProjectLabel()
  if (box !== 'launcher' || !pickProject) return null
  // The first pick, "Any projects" (Rom, 11-28): the agent picks the project the task needs, from the person's, and asks when it cannot tell (Rom 11-22; his words C, 11-25).
  const none: NoneRow = { label: 'Any projects', tip: 'Any of your projects: the agent picks the one your task needs, and asks you when it can’t tell', row: { label: 'Any projects', detail: agentPicksDetail(projects.map(project => project.label ?? label(project.id, project.name))) }, agent: true }
  return <ProjectList none={none} picked={projectId ?? null} onPick={id => pickProject(id ?? undefined)} />
}

/**
 * What the agent's pick says under its name (his pick C, 11-25): the projects it picks from, by
 * name, the first few and how many more, and that it asks when it cannot tell.
 */
export function agentPicksDetail(names: readonly string[]): string {
  if (names.length === 0) return 'From the projects you add, by your task. It asks you when it can’t tell.'
  const shown = names.length > 3 ? [...names.slice(0, 3), `${names.length - 3} more`] : [...names]
  const said = shown.length === 1 ? shown[0]! : `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)!}`
  return `From ${said}, by your task. It asks you when it can’t tell.`
}
