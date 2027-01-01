import { useMemo, useState, type ComponentProps } from 'react'
import type { SessionRepo } from '@openagt/sessions/folder'
import { Check, ChevronDown, GitBranch, Search } from 'lucide-react'
import { CodeWords,
  Combobox,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  NO_PROJECT,
  useProjects,
  MENU_BODY_CLASS,
  MENU_ITEM_CLASS,
  MENU_POPUP_CLASS,
  MENU_TRIGGER_OPEN_CLASS,
  PICKER_SEARCH_CLASS,
  MenuMark,
  OptionLabel,
  ScrollArea,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  cn,
  isUnreachable,
  tellNextSessionPicked,
  useAction,
  useLoaded,
  useModuleHost,
  usePickerSearch,
  usePopupPosition,
  type ProjectSummary,
} from '@openagt/ui/module'
import { SetupLoading, SetupRow, SetupSaid, usePickClass, type UiComposerControlProps } from '@openagt/sessions/parts'
import type { StartFrom } from '../src/start-from.js'
import { server, type StartPlaces } from './calls.js'
import { counted, reposIn, withRepos } from './ReposControl.js'
import { folderName } from '../src/repo-names.js'

// The branch a session starts from, a row of the box's menu (`composer.control` at `context`), after
// the session's repos. With repos copied into the session's folder it is
// "Branches", as Claude Code on the web's with more than one repo: a row per repo, the project's
// first, each with the branch it starts from and a menu of origin's others; a copy's pick goes with
// the Start in its session options. With none, In the launcher, a menu to pick it: the project's main branch (origin's
// default branch, fetched fresh) first, then "My local branch", the branch the project's folder is
// on, as committed on this computer, then what origin has now, read each time the menu opens, with a
// search for a repository that has hundreds. The button reads the pick itself, so where a Start
// begins is on screen with the menu shut. The pick holds for every next session of the project on this
// computer (`START_FROM`), and the session's checkout step reads it. Drawn only where it is obeyed: a
// project with a remote whose folder is on a branch. A session's menu says the branch it started
// from, as its record vouches for it, and the one it works on in the hover; a profile's editor,
// for any project, draws nothing.

/** The most rows the menu draws at once: the search reaches the rest. */
const ROWS_DRAWN = 200

export function StartControl(props: UiComposerControlProps) {
  if (props.in === 'profile') return null
  if (props.in === 'session') return props.projectId !== undefined ? <StartedFrom projectId={props.projectId} sessionId={props.sessionId} /> : null
  return <LauncherStart {...props} />
}

/** The launcher's: "Branches" with repos copied into the session's folder, else the branch the project's sessions start from; in the project's own folder a session is on the branch the folder has out, and starts from none. */
function LauncherStart(props: UiComposerControlProps) {
  const own = useProjects().find(project => project.id === props.projectId)
  const repos = reposIn(props, own?.path)
  const inFolder = props.worksIn === 'folder'
  if (repos.length > 0) return <BranchesMenu projectId={props.projectId} inFolder={inFolder} own={own} repos={repos} onRepos={picked => props.onChange(withRepos(props.options, picked, props.defaults))} busy={props.busy} />
  return props.projectId !== undefined && !inFolder ? <StartFromMenu projectId={props.projectId} busy={props.busy} /> : null
}

/** What a refused read answers; one that did not reach OpenAgent is made again until it does. */
const unlessUnreached =
  <T,>(refused: T) =>
  (err: unknown): T => {
    if (isUnreachable(err)) throw err
    return refused
  }

/** Why a pick was not saved, under the row whose button still says the one before it. */
const notSaved = (error: string | null) => (error === null ? {} : { note: <span role="alert" className="text-danger"><CodeWords text={error} /></span> })

/** The value a project's start pick has in its menu: `main`, `local`, or `published:<branch>`. */
function pickValue(pick: StartFrom | undefined): string {
  return pick === undefined ? 'main' : pick.kind === 'local' ? 'local' : `${pick.kind}:${pick.branch}`
}

/**
 * "Branches": where each repo of the session starts from, as Claude Code on the web's with more
 * than one repo. The project's row picks as its own menu does, for every next session; a copy's goes
 * with this Start (`options['git-branches'].repos[].base`). Origin's branches are read as the menu opens.
 */
function BranchesMenu({ projectId, inFolder, own, repos, onRepos, busy }: { projectId?: string | undefined; inFolder: boolean; /** The project the box is in. */ own: ProjectSummary | undefined; repos: readonly SessionRepo[]; onRepos: (repos: SessionRepo[]) => void; busy: boolean }) {
  const host = useModuleHost()
  const [open, setOpen] = useState(false)
  const [asked, setAsked] = useState(0)
  const saving = useAction()
  const projectName = own ? folderName(own.path) : undefined
  const places = useLoaded<StartPlaces | null>(projectId !== undefined && !inFolder ? () => server(host).startPlaces(projectId, {}) : null, null, [projectId, inFolder, asked], { remember: `git-branches:start-places:${projectId ?? ''}` })
  const others = useLoaded<{ branches?: string[] } | null>(open && projectId !== undefined && places ? () => server(host).startBranches(projectId, {}).catch(() => ({})) : null, null, [open, projectId, places !== null])
  const pickProject = async (value: string) => {
    if (projectId === undefined) return
    const next: StartFrom | undefined = value === 'main' ? undefined : value === 'local' ? { kind: 'local' } : { kind: 'published', branch: value.slice('published:'.length) }
    const { ok } = await saving.run(() => server(host).pickStart(projectId, next ? { pick: next } : {}), 'Could not save the change.')
    if (!ok) return
    tellNextSessionPicked()
    setAsked(n => n + 1)
  }
  const pickCopy = (repo: SessionRepo, base: string | undefined) => {
    onRepos(repos.map(had => (had.from !== repo.from ? had : base === undefined ? { name: had.name, from: had.from } : { ...had, base })))
  }
  const said = 'Where each repo starts from'
  return (
    <SetupRow icon={<GitBranch aria-hidden />} label="Branches" {...notSaved(saving.error)}>
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger render={<DropdownMenuTrigger disabled={busy} aria-label="Branches each repo starts from" className={MENU_TRIGGER_OPEN_CLASS} render={<BranchButton label={counted(repos.length + (places ? 1 : 0))} />} />} />
        <TooltipContent>{said}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="start" className="w-[20rem] max-w-[var(--available-width)]">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="font-normal">{said}</DropdownMenuLabel>
          {places && (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <span className="min-w-0 flex-1 truncate">{projectName ?? 'This project'}</span>
                <span className="shrink-0 text-xs text-muted-foreground">{startFromLabel(places.pick, places.main, places.local)}</span>
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="max-h-[20rem] w-[18rem] overflow-y-auto">
                <DropdownMenuRadioGroup value={pickValue(places.pick)} onValueChange={value => void pickProject(String(value))}>
                  <BranchItem value="main" label={places.main} picked={pickValue(places.pick)} />
                  <BranchItem value="local" label={`${places.local} (local)`} picked={pickValue(places.pick)} />
                  {(others?.branches ?? []).slice(0, ROWS_DRAWN).map(branch => (
                    <BranchItem key={branch} value={`published:${branch}`} label={branch} picked={pickValue(places.pick)} />
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          )}
          {repos.map(repo => (
            <CopyBranches key={repo.from} projectId={projectId ?? NO_PROJECT} repo={repo} open={open} onPick={base => pickCopy(repo, base)} />
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
    </SetupRow>
  )
}

/** A branch in a menu of "Branches": its name, and the tick at the row's end where it is the one picked. */
function BranchItem({ value, label, picked }: { value: string; label: string; picked: string }) {
  return (
    <DropdownMenuRadioItem value={value}>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {value === picked && (
        <MenuMark className="ml-auto">
          <Check className="size-3.5" aria-hidden />
        </MenuMark>
      )}
    </DropdownMenuRadioItem>
  )
}

/** A copy's row of "Branches": its name and the branch it starts from, and a menu of its origin's branches, its main one first. */
function CopyBranches({ projectId, repo, open, onPick }: { projectId: string; repo: SessionRepo; open: boolean; onPick: (base: string | undefined) => void }) {
  const host = useModuleHost()
  const read = useLoaded<{ main?: string; branches?: string[] } | null>(open ? () => server(host).repoBranches(projectId, { folder: repo.from }).catch(() => ({})) : null, null, [open, repo.from], {
    remember: `git-branches:repo-branches:${repo.from}`,
  })
  const main = read?.main ?? 'main'
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <span className="min-w-0 flex-1 truncate">{repo.name}</span>
        <span className="shrink-0 text-xs text-muted-foreground">{repo.base ?? main}</span>
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="max-h-[20rem] w-[18rem] overflow-y-auto">
        <DropdownMenuRadioGroup value={repo.base ?? ''} onValueChange={value => onPick(value === '' ? undefined : String(value))}>
          <BranchItem value="" label={main} picked={repo.base ?? ''} />
          {(read?.branches ?? []).slice(0, ROWS_DRAWN).map(branch => (
            <BranchItem key={branch} value={branch} label={branch} picked={repo.base ?? ''} />
          ))}
        </DropdownMenuRadioGroup>
        {read === null ? <p className="px-2 py-1.5 text-xs text-muted-foreground">Reading the branches on origin…</p> : read.branches === undefined ? <p className="px-2 py-1.5 text-xs text-muted-foreground">Could not read the other branches from origin.</p> : null}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  )
}

/** A session's start, said and not offered: a session keeps where it started. A start that cannot be said is left out. */
function StartedFrom({ projectId, sessionId }: { projectId: string; sessionId?: string | undefined }) {
  const host = useModuleHost()
  // Read once: where a session started never changes; the branch it works on is the hover's.
  const read = useLoaded<{ from?: string; on?: string } | null>(sessionId !== undefined ? () => server(host).startedFrom(projectId, { sessionId }).catch(unlessUnreached({})) : null, null, [projectId, sessionId], {
    remember: `git-branches:started-from:${projectId}:${sessionId ?? ''}`,
  })
  if (read === null && sessionId !== undefined) return <SetupLoading icon={<GitBranch aria-hidden />} label="Started from" />
  const from = read?.from
  if (from === undefined) return null
  const on = read?.on
  const said = on !== undefined && on !== from ? `Started from ${from}, works on ${on}` : `Started from ${from}`
  return <SetupSaid icon={<GitBranch aria-hidden />} label="Started from" value={from} tip={said} />
}

/** What the button reads for a pick (none is the main branch): the branch's name, the local one marked as such. */
function startFromLabel(pick: StartFrom | undefined, main: string, local: string): string {
  if (pick?.kind === 'local') return `${local} (local)`
  if (pick?.kind === 'branch') return `${pick.branch} (local)`
  return pick?.kind === 'published' ? pick.branch : main
}

/**
 * The branch row's pick, by look alone: the branch, and the chevron of a select. Of a set width at
 * most: a branch's name can run past the row's.
 */
function BranchButton({ label, className, ...props }: { label: string } & ComponentProps<'button'>) {
  return (
    <button type="button" {...props} className={cn(usePickClass(), 'max-w-[16rem]', className)}>
      <span className="truncate">{label}</span>
      <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
    </button>
  )
}

/** A row of the menu. `label` and `value` are the names the search and the list know a row by. */
interface Row {
  value: string
  label: string
  pick: StartFrom | undefined
  description?: string
}

const samePick = (a: Row, b: Row): boolean => a.value === b.value

/** The launcher's pick, loading until where the project can start from is read: nothing where there is no pick to make. */
function StartFromMenu({ projectId, busy }: { projectId: string; busy: boolean }) {
  const host = useModuleHost()
  // Read again once a pick is saved: the button reads what was saved.
  const [asked, setAsked] = useState(0)
  const saving = useAction()
  const places = useLoaded<StartPlaces | null | undefined>(() => server(host).startPlaces(projectId, {}).catch(unlessUnreached(null)), undefined, [projectId, asked], { remember: `git-branches:start-places:${projectId}` })
  if (places === undefined) return <SetupLoading icon={<GitBranch aria-hidden />} label="Starts from" />
  if (places === null) return null
  const pick = async (next: StartFrom | undefined) => {
    const { ok } = await saving.run(() => server(host).pickStart(projectId, next ? { pick: next } : {}), 'Could not save the change.')
    if (!ok) return
    tellNextSessionPicked()
    setAsked(n => n + 1)
  }
  return <Menu projectId={projectId} places={places} busy={busy} error={saving.error} onPick={next => void pick(next)} />
}

function Menu({ projectId, places, busy, error, onPick }: { projectId: string; places: StartPlaces; busy: boolean; /** Why the last pick was not saved. */ error: string | null; onPick: (pick: StartFrom | undefined) => void }) {
  const host = useModuleHost()
  const { main, local, pick } = places
  const position = usePopupPosition()
  const label = startFromLabel(pick, main, local)
  const search = usePickerSearch()
  const { open } = search
  // A call that fails on the way is a list that could not be read.
  const read = useLoaded<{ branches?: string[]; local?: string[] } | null>(open ? () => server(host).startBranches(projectId, {}).catch(() => ({})) : null, null, [open, projectId], { remember: `git-branches:start-branches:${projectId}` })
  const others = read?.branches
  // The folder's own branches that origin lacks, a branch never pushed among them: after the folder's, before origin's.
  const own = read?.local
  const rows = useMemo<Row[]>(
    () => [
      { value: 'main', label: main, pick: undefined, description: "The project's main branch, updated from origin first." },
      { value: 'local', label: `My local branch ${local}`, pick: { kind: 'local' }, description: "The branch checked out in the project's folder, without your uncommitted changes. If the agent publishes its branch, your unpushed commits are published too." },
      ...(own ?? []).map((branch): Row => ({ value: `branch:${branch}`, label: `${branch} (local)`, pick: { kind: 'branch', branch } })),
      ...(others ?? []).map((branch): Row => ({ value: `published:${branch}`, label: branch, pick: { kind: 'published', branch } })),
    ],
    [main, local, own, others],
  )
  const picked = pick === undefined ? rows[0]! : pick.kind === 'local' ? rows[1]! : (rows.find(row => row.value === pickValue(pick)) ?? { value: pickValue(pick), label: startFromLabel(pick, main, local), pick })
  return (
    <SetupRow icon={<GitBranch aria-hidden />} label="Starts from" {...notSaved(error)}>
    <Combobox.Root<Row>
      items={rows}
      limit={ROWS_DRAWN}
      value={picked}
      isItemEqualToValue={samePick}
      {...search.root}
      onValueChange={row => {
        if (row) onPick(row.pick)
      }}
    >
      <Tooltip>
        <TooltipTrigger render={<Combobox.Trigger disabled={busy} aria-label="The agent starts from" className={MENU_TRIGGER_OPEN_CLASS} {...search.trigger} render={<BranchButton label={label} />} />} />
        <TooltipContent>{`The agent starts from ${label}`}</TooltipContent>
      </Tooltip>
      <Combobox.Portal>
        <Combobox.Positioner {...position} sideOffset={6} align="start" className="z-50 outline-none">
          <Combobox.Popup data-overlay="picker" aria-label="The agent starts from" className={cn(MENU_POPUP_CLASS, 'w-[22rem] max-w-[var(--available-width)]')}>
            <div className={PICKER_SEARCH_CLASS}>
              <Search className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              <Combobox.Input aria-label="Search branches" placeholder="Search branches" className="h-5 w-full min-w-0 bg-transparent text-sm outline-none placeholder:text-muted-foreground" />
            </div>
            {/* The menu opens upward from the box's row: a list of a set height keeps the search and the first rows where they are as the answer lands, and as the search narrows it. */}
            <ScrollArea viewportClassName="h-[min(20rem,calc(var(--available-height)-2.5rem))]">
              <div className={MENU_BODY_CLASS}>
                <p className="px-2 py-1.5 text-xs font-normal text-muted-foreground">The agent starts from</p>
                <Combobox.Empty className="px-2 py-1.5 text-xs text-muted-foreground empty:hidden">No branch by that name.</Combobox.Empty>
                <Combobox.List>
                  {(row: Row) => (
                    <Combobox.Item key={row.value} value={row} className={MENU_ITEM_CLASS}>
                      {row.description !== undefined ? <OptionLabel label={row.label} description={row.description} /> : <span className="min-w-0 flex-1 leading-5 [overflow-wrap:anywhere]">{row.label}</span>}
                      {/* The pick is the tick at the row's end. */}
                      {row.value === picked.value && (
                        <MenuMark className="ml-auto">
                          <Check className="size-3.5" aria-hidden />
                        </MenuMark>
                      )}
                    </Combobox.Item>
                  )}
                </Combobox.List>
                {/* In one place, at the list's end: the rows above it stand still when the answer lands. */}
                {read === null ? (
                  <p role="status" className="px-2 py-1.5 text-xs text-muted-foreground">Reading the branches on origin…</p>
                ) : others === undefined ? (
                  <p role="status" className="px-2 py-1.5 text-xs text-muted-foreground">Could not read the other branches from origin.</p>
                ) : others.length + 2 > ROWS_DRAWN ? (
                  <p className="px-2 py-1.5 text-xs text-muted-foreground">Search to see more of the {others.length} branches.</p>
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
