import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, Cloud, FolderGit2, Lock, Plus, Search, X } from 'lucide-react'
import {
  cn,
  Combobox,
  MENU_BODY_CLASS,
  MENU_ITEM_CLASS,
  MENU_POPUP_CLASS,
  MENU_TRIGGER_OPEN_CLASS,
  PICKER_SEARCH_CLASS,
  MenuMark,
  MiddleCut,
  ModuleHostContext,
  ScrollArea,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  useLoaded,
  useOptionsAt,
  usePickerSearch,
  usePopupPosition,
  useProjects,
  type ProjectSummary,
} from '@openagt/ui/module'
import { SetupLoading, SetupRow, usePickClass, type UiComposerControlProps } from '@openagt/sessions/parts'
import type { SessionOptions } from '@openagt/sessions'
import { folderName, nameRepos } from '../src/repo-names.js'
import type { SessionRepo } from '@openagt/sessions/folder'

// The repos a session works with, a row of the box's menu (`composer.control` at `context`): each
// copied into the session's folder, beside the session's checkout of its project or, with no project,
// as all it works in. In the launcher, over its profile's, and in a profile's editor, over
// Default's, a menu ticks them on and off, written to the session's options (`options['git-branches'].repos`), each named as its copy will be; in a
// session, the repos its record keeps stay ticked, and one ticked beside them goes with the next message.

/** The most rows a search lists. */
const SEARCH_SHOWN = 200

/** How many repos the menu lists before a search: the search reaches the rest. */
const REPOS_SHOWN = 20

/** How soon the menu asks again while the repos on this computer are still being looked for. */
const ASK_AGAIN_MS = 2000

/** A repo on this computer that is no project, as a module offers it (`project.repos`). */
interface RepoHere {
  path: string
  name: string
  /** Its address at its host, or its folder. */
  detail: string
}

/** A repo a module offers only at an address (`project.repos`), not on this computer: a pick makes it a project first (`project.add`). */
interface RepoAway {
  address: string
  name: string
  /** What is said under its name: whether only some can see it, that it is not here, why it is listed. */
  detail: string
}

/** What the modules offer: the repos on this computer, by folder; the ones only at an address, under each module's heading; and whether some are still being read. */
interface ReposRead {
  repos: RepoHere[]
  away: { label: string; repos: RepoAway[] }[]
  loading: boolean
}

/**
 * The repos the modules offer (`project.repos`), as the launcher's project picker lists them: the
 * ones on this computer, by folder, and those only at an address (on GitHub), each under its
 * module's heading, which a pick clones here as a project before it is copied into the session
 * (his pick, 2026-11-26: as the launcher). Read each time the menu opens, and again shortly while
 * one is still being read.
 */
function useReposHere(open: boolean): ReposRead | null {
  const where = useOptionsAt('project.repos', undefined)
  const [again, setAgain] = useState(0)
  const read = useLoaded<ReposRead | null>(
    async () => {
      const answers = await Promise.all(where.map(async ({ option, host }) => ({ label: option.label, ...(await option.repos(host).catch(() => ({ repos: [], loading: false }))) })))
      const repos = answers.flatMap(answer => answer.repos.flatMap(repo => (repo.folder !== undefined ? [{ path: repo.folder, name: repo.label, detail: repo.detail ?? repo.folder }] : [])))
      // A repository here already, as a folder, is listed once: by its folder.
      const here = new Set(answers.flatMap(answer => answer.repos.flatMap(repo => (repo.folder !== undefined && repo.address !== undefined ? [repo.address.toLowerCase()] : []))))
      const away = answers
        .map(answer => ({
          label: answer.label,
          repos: answer.repos.flatMap(repo =>
            repo.folder === undefined && repo.address !== undefined && !here.has(repo.address.toLowerCase())
              ? [{ address: repo.address, name: repo.label, detail: [repo.private ? 'Private' : undefined, 'Not on this computer', repo.why].filter(Boolean).join(' · ') }]
              : [],
          ),
        }))
        .filter(group => group.repos.length > 0)
      return { repos, away, loading: answers.some(answer => answer.loading === true) }
    },
    null,
    [open, again, where],
  )
  useEffect(() => {
    if (!open || !read?.loading) return
    const later = setTimeout(() => setAgain(k => k + 1), ASK_AGAIN_MS)
    return () => clearTimeout(later)
  }, [open, read])
  return read
}

/** A row of the menu: a repo, a project's or one that is no project, here or only at an address. */
interface Row {
  value: string
  label: string
  /** Under the label, muted: the repo's address, or its folder when it has none. */
  detail: string
  /** Its folder; for a repo only at an address, its row's value, which no folder is. */
  path: string
  /** A repo only at an address: a pick makes it a project first. */
  address?: string
  /** What the search matches besides the label. */
  search: string
}

type Group = {
  value: string
  label: string
  items: Row[]
}

/**
 * How a row answers what is typed: 0 when its name, or its name after its owner's, starts with it, 1
 * when its name has it, 2 when only its folder or its address does. A folder's path has the name of
 * the person's home, and of the folder their projects are in: typed, it finds every row.
 */
const farOff = (row: Row, query: string): number => {
  const at = row.label.toLowerCase().indexOf(query)
  return at < 0 ? 2 : at === 0 || row.label[at - 1] === '/' ? 0 : 1
}

/**
 * The groups the menu lists for a search, as Claude Code on the web lists its repos: the picked
 * ones on top, then the projects of this computer and the repos that are no project, none of them
 * picked. With nothing typed, only the first {@link REPOS_SHOWN} repos; a search finds any of
 * them, by name, folder or address, and keeps every picked one in sight.
 */
export function repoGroups(projects: readonly Row[], repos: readonly Row[], picked: readonly SessionRepo[], typed: string, away: readonly Group[] = []): Group[] {
  const query = typed.trim().toLowerCase()
  const isPicked = (row: Row) => picked.some(repo => repo.from === row.path)
  const matching = (rows: readonly Row[], most: number) => {
    const left = rows.filter(row => !isPicked(row) && (!query || `${row.label}\n${row.search}`.toLowerCase().includes(query)))
    return (query ? left.sort((a, b) => farOff(a, query) - farOff(b, query)) : left).slice(0, most)
  }
  return [
    { value: 'picked', label: '', items: picked.map<Row>(repo => ({ value: `picked:${repo.from}`, label: repo.name, detail: repo.from, path: repo.from, search: repo.from })) },
    { value: 'projects', label: 'Projects', items: matching(projects, SEARCH_SHOWN) },
    { value: 'repos', label: 'Repos', items: matching(repos, query ? SEARCH_SHOWN : REPOS_SHOWN) },
    ...away.map(group => ({ ...group, items: matching(group.items, query ? SEARCH_SHOWN : REPOS_SHOWN) })),
  ].filter(group => group.items.length > 0)
}

/**
 * What the Repos button says, as Claude Code on the web's repo button: the first repo and how many
 * more. With a project, its own repo leads and the copies are the more; with none, the first copy,
 * or "Repos" while there is none.
 */
export function reposLabel(project: string | undefined, picked: readonly SessionRepo[]): { first: string; more: number } {
  if (project !== undefined) return { first: project, more: picked.length }
  return picked.length === 0 ? { first: 'Repos', more: 0 } : { first: picked[0]!.name, more: picked.length - 1 }
}

/** What the Repos button's hover says of a session's repos, with or without any. */
export function reposSaid(names: readonly string[]): string {
  return names.length === 0 ? "Repos to copy into the session's folder" : `Copied into the session's folder: ${names.join(', ')}`
}

/** How many repos, in words. */
export const counted = (count: number): string => `${count} repo${count === 1 ? '' : 's'}`

// The row's list, one on both pages: the repos the session works with (Rom's "repos are
// just context"), as Claude Code on the web's repo picker (his pick D, 11-26). The picked ones are
// on top, each with a × that takes it off and its tick; a project's own repo leads them, kept with
// the project (a lock, no ×), and so do the copies a session already has. Every other row has a +
// always in sight (the web's shows only under the pointer, which hid that more than one repo can be
// picked), and a press anywhere on it adds it: the session copies the repo into the session's folder,
// and leaves the repo's own folder as it was. The button says the first repo and how many more.
export function ReposMenu({
  picked,
  projects,
  busy,
  onChange,
  without,
  project,
  kept,
}: {
  picked: readonly SessionRepo[]
  projects: readonly ProjectSummary[]
  busy: boolean
  /** The whole pick, each repo named as its copy will be. */
  onChange: (picked: SessionRepo[]) => void
  /** A folder left out of the list: the session's own project. */
  without?: string | undefined
  /** The session's own project, by its name: its repo leads the picked ones, kept with the project. */
  project?: string | undefined
  /** In a session: the repos it has, ticked and kept; a repo ticked beside them goes with its next message. */
  kept?: readonly SessionRepo[] | undefined
}) {
  const search = usePickerSearch()
  const { open, typed } = search
  const position = usePopupPosition()
  const pickClass = usePickClass()
  const repos = useReposHere(open)
  const projectRows = useMemo<Row[]>(
    () => projects.filter(p => p.path !== without).map(p => ({ value: `project:${p.id}`, label: folderName(p.path), detail: p.path, path: p.path, search: p.path })),
    [projects, without],
  )
  const repoRows = useMemo<Row[]>(
    () => (repos?.repos ?? []).filter(repo => repo.path !== without).map(repo => ({ value: `repo:${repo.path}`, label: repo.name, detail: repo.detail, path: repo.path, search: `${repo.path}\n${repo.detail}` })),
    [repos, without],
  )
  // The repos only at an address, under each module's heading, left out where a project has the address.
  const projectAddresses = useMemo(() => new Set(projects.flatMap(p => (p.remote ? [p.remote.toLowerCase()] : []))), [projects])
  const awayGroups = useMemo<Group[]>(
    () =>
      (repos?.away ?? []).map((group, at) => ({
        value: `away:${at}`,
        label: group.label,
        items: group.repos
          .filter(repo => !projectAddresses.has(repo.address.toLowerCase()))
          .map(repo => ({ value: `where:${repo.address}`, label: repo.name, detail: repo.detail, path: `where:${repo.address}`, address: repo.address, search: `${repo.address}\n${repo.detail}` })),
      })),
    [repos, projectAddresses],
  )
  const groups = repoGroups(projectRows, repoRows, picked, typed, awayGroups)
  // The panel that makes a repo only at an address a project (`project.add`, `projects`'s), open for that address.
  const [adding, setAdding] = useState<string | null>(null)
  // Drawn as its own module's: what it asks of its server is that module's, not this one's.
  const adder = useOptionsAt('project.add', undefined)[0]
  const AddPanel = adder?.option.Panel
  const trigger = useRef<HTMLButtonElement>(null)
  /** The whole pick for these folders: a session keeps the repos it has, a new one is named beside them, and a repo picked already keeps the branch picked for it. */
  const pickFolders = (folders: readonly string[]): SessionRepo[] => {
    const named = kept ? [...kept, ...nameRepos(folders.filter(folder => !kept.some(repo => repo.from === folder)), kept)] : nameRepos(folders)
    return named.map(repo => {
      const base = picked.find(had => had.from === repo.from)?.base
      return base !== undefined ? { ...repo, base } : repo
    })
  }
  // The picked ones as the menu's rows: a row is the same repo as a pick by its folder.
  const pickedRows = groups.find(group => group.value === 'picked')?.items ?? []
  const isPicked = (row: Row) => picked.some(repo => repo.from === row.path)
  const isKept = (row: Row) => kept?.some(repo => repo.from === row.path) === true
  // What a picked row says beside its name: a copy beside the project, or one going with the next message.
  const tagOf = (row: Row): string | undefined => (kept && !isKept(row) ? 'with your next message' : project !== undefined ? 'copy' : undefined)
  const label = reposLabel(project, picked)

  return (
    <SetupRow icon={<FolderGit2 aria-hidden />} label="Repos">
      {adder && AddPanel && adding !== null && (
        <ModuleHostContext.Provider value={adder.host}>
          <AddPanel address={adding} opener={trigger} onAdded={path => onChange(pickFolders([...picked.map(repo => repo.from), path]))} onClose={() => setAdding(null)} />
        </ModuleHostContext.Provider>
      )}
      <Combobox.Root<Row, true>
        multiple
        items={groups}
        filteredItems={groups}
        value={pickedRows}
        isItemEqualToValue={(row, pick) => row.path === pick.path}
        itemToStringLabel={row => row.label}
        autoHighlight
        {...search.root}
        onValueChange={rows => {
          // A repo only at an address is made a project first: its folder is picked once it is one.
          const away = rows.find(row => row.address !== undefined)
          if (away?.address !== undefined) {
            if (AddPanel) setAdding(away.address)
            return
          }
          onChange(pickFolders(rows.map(row => row.path)))
        }}
      >
        <Tooltip>
          <TooltipTrigger
            render={
              <Combobox.Trigger
                ref={trigger}
                disabled={busy}
                aria-label={picked.length > 0 ? `Repos: ${counted(picked.length)}` : 'Repos'}
                className={MENU_TRIGGER_OPEN_CLASS}
                {...search.trigger}
                render={
                  <button type="button" className={cn(pickClass, 'max-w-[16rem]')}>
                    <span className="truncate">{label.first}</span>
                    {label.more > 0 && <span className="shrink-0 text-muted-foreground">+{label.more}</span>}
                    <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                  </button>
                }
              />
            }
          />
          <TooltipContent>{reposSaid(picked.map(repo => repo.name))}</TooltipContent>
        </Tooltip>
        <Combobox.Portal>
          <Combobox.Positioner {...position} sideOffset={6} align="start" className="z-50 outline-none">
            <Combobox.Popup data-overlay="picker" aria-label="Repos" className={cn(MENU_POPUP_CLASS, 'w-[24rem] max-w-[var(--available-width)]')}>
              <div className={PICKER_SEARCH_CLASS}>
                <Search className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                <Combobox.Input aria-label="Search repos" placeholder="Search repos" className="h-5 w-full min-w-0 bg-transparent text-sm outline-none placeholder:text-muted-foreground" />
              </div>
              <ScrollArea viewportClassName="h-[min(20rem,calc(var(--available-height)-5rem))]">
                <div className={MENU_BODY_CLASS}>
                  {/* The project's own repo leads, kept with the project. */}
                  {project !== undefined && without !== undefined && (
                    <div role="presentation" className={cn(MENU_ITEM_CLASS, 'cursor-default')}>
                      <MenuMark>
                        <FolderGit2 className="size-3.5" aria-hidden />
                      </MenuMark>
                      <RowWords label={project} detail={without} tag="project" />
                      <Lock className="size-3.5 shrink-0 text-muted-foreground" aria-label="Always included: the project's repo" />
                      <MenuMark className="w-4 justify-center">
                        <Check className="size-4" aria-hidden />
                      </MenuMark>
                    </div>
                  )}
                  <Combobox.Empty className="px-2 py-1.5 text-xs text-muted-foreground empty:hidden">{typed.trim() === '' || repos === null || repos.loading ? '' : 'No repo by that name.'}</Combobox.Empty>
                  <Combobox.List>
                    {(group: Group) => (
                      <Combobox.Group key={group.value} items={group.items}>
                        {group.label ? <Combobox.GroupLabel className="px-2 pt-2 pb-1 text-xs font-semibold text-muted-foreground">{group.label}</Combobox.GroupLabel> : null}
                        <Combobox.Collection>
                          {(row: Row) => (
                            <Combobox.Item key={row.value} value={row} className={MENU_ITEM_CLASS}>
                              <MenuMark>{row.address !== undefined ? <Cloud className="size-3.5" aria-hidden /> : <FolderGit2 className="size-3.5" aria-hidden />}</MenuMark>
                              <RowWords label={row.label} detail={row.detail} tag={isPicked(row) ? tagOf(row) : undefined} />
                              {/* At the right, where every menu's mark stands: a picked one's × (a lock for one the session keeps) and its tick; any other's +. */}
                              {isPicked(row) ? (
                                <>
                                  {isKept(row) ? <Lock className="size-3.5 shrink-0 text-muted-foreground" aria-label="Copied already" /> : <X className="size-3.5 shrink-0 text-muted-foreground" aria-label="Remove" />}
                                  <MenuMark className="w-4 justify-center">
                                    <Check className="size-4" aria-hidden />
                                  </MenuMark>
                                </>
                              ) : (
                                <MenuMark className="w-4 justify-center">
                                  <span className="flex size-4 items-center justify-center rounded-sm border border-border text-primary">
                                    <Plus className="size-3" aria-label="Add" />
                                  </span>
                                </MenuMark>
                              )}
                            </Combobox.Item>
                          )}
                        </Combobox.Collection>
                      </Combobox.Group>
                    )}
                  </Combobox.List>
                  <p className="px-2 pt-1.5 pb-1 text-xs text-muted-foreground">
                    {project !== undefined ? "+ copies another repo into the session's folder." : kept ? "+ copies another repo into the session's folder, with your next message." : "+ copies a repo into the session's folder."}
                  </p>
                  {repos === null || repos.loading ? (
                    <p role="status" className="px-2 py-1.5 text-xs text-muted-foreground">Looking for repos…</p>
                  ) : !typed.trim() && repos.repos.length > REPOS_SHOWN ? (
                    <p className="px-2 py-1.5 text-xs text-muted-foreground">Search to see more of the {repos.repos.length} repos.</p>
                  ) : null}
                </div>
              </ScrollArea>
            </Combobox.Popup>
          </Combobox.Positioner>
        </Combobox.Portal>
      </Combobox.Root>
    </SetupRow>
  )
}

/** A row's words: its name, with a word on it (`project`, `copy`), and its folder or address under it, cut in its middle. */
function RowWords({ label, detail, tag }: { label: string; detail: string; tag?: string | undefined }) {
  return (
    <span className="min-w-0 flex-1 leading-5">
      <span className="flex min-w-0 items-center gap-1.5">
        <span className="truncate">{label}</span>
        {tag && <span className="shrink-0 rounded-full border border-border px-1.5 text-xs leading-4 text-muted-foreground">{tag}</span>}
      </span>
      {/* Its path on one line, cut in its middle: where it starts and the folder it ends in show, and the
          whole of it is in the title and said to a screen reader. */}
      <span data-line2 title={detail} className="flex min-w-0 text-xs leading-4 text-muted-foreground">
        <MiddleCut text={detail} />
      </span>
    </span>
  )
}

/** The repos of the box: the ones picked, else the ones that hold where none are (`defaults`), without `own`, the folder of the project it is in, whose checkout is the session's. */
export function reposIn({ options, defaults }: Pick<UiComposerControlProps, 'options' | 'defaults'>, own: string | undefined): readonly SessionRepo[] {
  return (options['git-branches']?.repos ?? defaults?.['git-branches']?.repos ?? []).filter(repo => repo.from !== own)
}

/** The session options with these repos picked: the slice keeps its other picks, and goes when it holds none. None at all is a pick over the ones in `defaults`. */
export function withRepos(options: SessionOptions, repos: readonly SessionRepo[], defaults?: SessionOptions): SessionOptions {
  const { 'git-branches': slice, ...others } = options
  const { repos: _was, ...rest } = slice ?? {}
  const kept = { ...rest, ...(repos.length > 0 || (defaults?.['git-branches']?.repos ?? []).length > 0 ? { repos: [...repos] } : {}) }
  return Object.keys(kept).length > 0 ? { ...others, 'git-branches': kept } : others
}

/**
 * The control: the menu that picks the repos, the project the box is in left out (its own checkout
 * is the session's). In a session, the repos it has stay ticked, and one ticked beside them is copied
 * in with the next message.
 */
export function ReposControl({ in: box, projectId, options, defaults, recorded, onChange, busy }: UiComposerControlProps) {
  const projects = useProjects()
  // In a session, the repos its record names stay ticked; a tick beside them goes with the next message.
  const kept = box === 'session' ? (recorded?.['git-branches']?.repos ?? []) : undefined
  const own = projects.find(project => project.id === projectId)
  // A session's are its record's, its profile's among them since it started.
  const under = box === 'session' ? undefined : defaults
  if (box !== 'session' && defaults === undefined) return <SetupLoading icon={<FolderGit2 aria-hidden />} label="Repos" />
  return <ReposMenu picked={reposIn({ options, ...(under !== undefined ? { defaults: under } : {}) }, own?.path)} projects={projects} busy={busy} kept={kept} onChange={picked => onChange(withRepos(options, picked, under))} without={own?.path} project={own ? folderName(own.path) : undefined} />
}
