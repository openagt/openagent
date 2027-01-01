import { useContext, useEffect, useMemo, useRef, useState, type ComponentType, type KeyboardEvent, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { Dialog as BaseDialog } from '@base-ui/react/dialog'
import { Autocomplete } from '@base-ui/react/autocomplete'
import { Blocks, Cloud, FolderGit2, LayoutDashboard, Search, Settings, X } from 'lucide-react'
import { spellingOfRemote, typedRepository } from '@openagt/git/repository-address'
import type { UiIcon, UiJumpResult } from '../module/places.js'
import type { ProjectSummary, Waiting } from '../../src/index.js'
import { SESSIONS_ID } from '../../src/project-address.js'
import { useMountedModules, type MountedOption } from '../lib/use-modules.js'
import { ModuleHostContext, type UiWhereRepo } from '../module/index.js'
import { moduleHost } from '../lib/module-host.js'
import { useOptionsAt } from './Places.js'
import { ProjectMark } from './ProjectMark.js'
import { HostServicesContext, INERT_HOST_SERVICES } from '../lib/host-services.js'
import type { Route } from '../lib/route.js'
import { foundParts, jumpGroups, projectHotkeys, type JumpRow } from '../lib/jump.js'
import { inPlace } from '../lib/in-place.js'
import { pressed, shortcutKeys, useShortcut } from '../lib/shortcut.js'
import { useProjectLabel } from '../lib/project-labels.js'
import { cn } from '../lib/utils.js'
import { KeyCaps } from './ShortcutList.js'
import { BACKDROP_CLASS } from './ui/dialog.js'
import { buttonVariants } from './ui/button.js'
import { Facts } from './ui/panel.js'
import { StateCell } from './ui/state.js'
import { JumpDetails, jumpState, waitsOn, type JumpAbout } from './JumpDetails.js'
import { useSettingsEntries, type Entry as SettingsEntry } from './SettingsPage.js'
import { isMobileScreen } from '../lib/use-mobile.js'

// The jump: ⌘K or Ctrl+K from anywhere, a few letters, and Enter is on the session, the page, the
// project or the repo meant. The recent sessions and the projects have short keys (#2628): `0`
// and Enter is the newest session, `v` and Enter the project vike, and so are the letters on its mark
// in the rail, `vi` (#2782). What this page has read already
// is searched in the frame of the key; what the modules find (the sessions, the tickets), and every repo, are read again as it
// opens, and what those reads add comes in under what is shown, so no row moves under a press. A
// row goes somewhere, a link with its address, but for a repo that is no project: it offers to add it.
// A repository's address pasted (or a page's of it, #2684) finds its repo; one no row has is offered to be added.
// Beyond a phone it takes the whole window (#2781), at once, in a frame of the focus' blue: the
// places to go to on the left (the projects, the pages, Settings' entries, what the modules find, the
// repos), what waits on the person and the modules' recent results, the sessions, in the middle, and
// on the right the details of the row the highlight is on;
// ← and → take the highlight to the other column. A column nothing typed is found in gives the other its room (#2965).
// Settings is among the pages, and its entries are found once something is typed (#2845): the person's
// and this computer's, and each project's, by that project's name too ("vike skills").

/** A repo that is no project, as the panel that makes it one takes it: its folder here, or its address. */
type RepoToAdd = { folder: string } | { address: string }

/** A place to jump to, with where it takes the page, or the repo it offers to add as a project. */
type Place = JumpRow & {
  /** Before the name, in a 16 square: a session's state, a page's icon, a project's mark. */
  mark: ReactNode
  /** Quieter, at the right: the project, what the session waits on, its pull request. */
  meta?: (string | undefined)[]
  /** What the details say of it while the highlight is on it. */
  about: JumpAbout
} & ({ to: Route; add?: undefined } | { to?: undefined; add: RepoToAdd })

/** A page's or a project's icon, as the sidebar draws it, in a row's mark. */
const iconMark = (Icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>): ReactNode => <Icon className="size-4 text-muted-foreground" aria-hidden />

/** Where the sessions last opened are kept, newest first, in this browser. */
const OPENED_KEY = 'oa.jump-opened'
const OPENED_KEPT = 20

function readOpened(): string[] {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(OPENED_KEY) ?? '[]')
    return Array.isArray(kept) ? kept.filter((key): key is string => typeof key === 'string') : []
  } catch {
    return []
  }
}

function keepOpened(key: string): void {
  try {
    localStorage.setItem(OPENED_KEY, JSON.stringify([key, ...readOpened().filter(kept => kept !== key)].slice(0, OPENED_KEPT)))
  } catch {
    // A browser that keeps nothing lists the newest sessions as the recent ones.
  }
}

/** Who opens the jump when its button is pressed: the one mounted. */
const openers = new Set<() => void>()

/** Opens the jump, as ⌘K or Ctrl+K does. */
export function openJump(): void {
  for (const open of openers) open()
}

const sessionKey = (projectId: string, sessionId: string): string => `${projectId}/${sessionId}`

/** What tells a result from the others: the place it opens. A session's is its session's key, by which what waits on the person and the sessions last opened are known too. */
const resultKey = ({ projectId, opens }: UiJumpResult): string => ('session' in opens ? sessionKey(projectId, opens.session) : [`page:${projectId}`, opens.page, ...(opens.path ?? [])].join('/'))

/** One of the modules' `jump.places`. */
type Finder = MountedOption<'jump.places'>

/** What tells a finder from the others. */
const finderKey = (finder: Finder): string => `${finder.package}/${finder.id}`

/** The heading of a finder's recent results: "Recent sessions". */
const recentLabel = (finder: Finder): string => `Recent ${finder.label.toLowerCase()}`

/** How many of a finder's recent results the jump lists before anything is typed, the sessions last opened first: the first finder's keyed `0` to `4`. */
const RECENT_SHOWN = 5

/** The heading of what waits on the person. */
const WAITING = 'Waiting on human'

/** What a finder found before its first read came. */
const NOT_READ = { results: [], for: undefined, before: new Set<string>() }

/** How soon the repos are read again while a module is still looking for some, in ms: as the project picker does. */
const REPOS_AGAIN_MS = 1500

/** A repository's name in the list: its address without the host, `vikejs/vike`. */
const repoName = (address: string): string => address.split('/').slice(1).join('/') || address

/** The highlight's row's neighbour in the column beside its own, to the left (-1) or the right (1): the row whose middle is nearest its own's height. */
function beside(list: HTMLElement, dir: -1 | 1): HTMLElement | undefined {
  const highlighted = list.querySelector<HTMLElement>('[role="option"][data-highlighted]')
  const columns = [...list.querySelectorAll<HTMLElement>('[data-column]')].sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left)
  const from = columns.findIndex(column => highlighted !== null && column.contains(highlighted))
  const rows = from < 0 ? [] : [...(columns[from + dir]?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])]
  if (highlighted === null || rows.length === 0) return undefined
  const middle = (row: HTMLElement) => {
    const box = row.getBoundingClientRect()
    return box.top + box.height / 2
  }
  const at = middle(highlighted)
  return rows.reduce((best, row) => (Math.abs(middle(row) - at) < Math.abs(middle(best) - at) ? row : best))
}

export function JumpPalette({ waiting, pages, projects, scope, here, hrefOf, go }: {
  /** What waits on the person, in its order. */
  waiting: readonly Waiting[]
  /** The pages of the dashboard and its modules that the sidebar lists, with the icon it gives each. */
  pages: readonly { segment: string; label: string; icon?: ComponentType<{ className?: string; 'aria-hidden'?: boolean }> | undefined }[]
  projects: readonly ProjectSummary[]
  /** The project picked in the sidebar, or none. */
  scope: string | null
  /** The session on the page now. */
  here: { projectId: string | null; sessionId: string | null }
  hrefOf: (to: Route) => string
  go: (to: Route) => void
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  // What had the focus before it opened: given it back when a repo's panel opened from it closes.
  const before = useRef<HTMLElement | null>(null)
  const show = () => {
    before.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setOpen(true)
  }
  useShortcut('jump', show)
  useEffect(() => {
    // `show` reads only the ref and the setter: the first one does for every press.
    openers.add(show)
    return () => void openers.delete(show)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const hereKey = here.projectId !== null && here.sessionId !== null ? sessionKey(here.projectId, here.sessionId) : null
  useEffect(() => {
    if (hereKey !== null) keepOpened(hereKey)
  }, [hereKey])

  // What the modules find (`jump.places`: the sessions, a project's tickets), in every project each is on in: read as the page comes
  // up, so the first opening has it at once, and again at each opening, the last read standing in meanwhile. Each module's is shown as it comes.
  // `for`: what was typed as it came. `before`: the results the read before it had, which stay among the rest when it comes.
  const services = useContext(HostServicesContext) ?? INERT_HOST_SERVICES
  const mounted = useMountedModules()
  const finders = mounted.options['jump.places']
  const [read, setRead] = useState<ReadonlyMap<string, { results: readonly UiJumpResult[]; for: string | undefined; before: ReadonlySet<string> }>>(new Map())
  const typed = useRef(query)
  typed.current = query
  const readOnce = useRef<unknown>(null)
  useEffect(() => {
    if (!open && readOnce.current === finders) return
    readOnce.current = finders
    let shown = true
    for (const finder of finders) {
      const inProjects = [...finder.projects, ...(finder.sessions ? [SESSIONS_ID] : [])]
      if (inProjects.length === 0) continue
      finder.list(moduleHost({ ...services, package: finder.package }), inProjects).then(
        results => {
          if (!shown) return
          const key = finderKey(finder)
          setRead(last => new Map(last).set(key, { results, for: typed.current, before: new Set(last.get(key)?.results.map(resultKey)) }))
        },
        // Refused: nothing is found in it, unless an earlier read stands.
        () => shown && setRead(last => (last.has(finderKey(finder)) ? last : new Map(last).set(finderKey(finder), { results: [], for: undefined, before: new Set() }))),
      )
    }
    return () => {
      shown = false
    }
    // The services are read as a call is made: a new read is for an opening, or other modules.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, finders])
  /** Each finder with what it found, and the icon the sidebar gives its module's page. */
  const found = useMemo(
    () => finders.map(finder => ({ finder, icon: mounted.views['app.page'].find(view => view.package === finder.package)?.icon ?? Blocks, ...(read.get(finderKey(finder)) ?? NOT_READ) })),
    [finders, mounted.views, read],
  )
  const recents = useMemo(() => found.filter(({ finder }) => finder.recent), [found])
  /** A finder's first answer is still out: what is typed may be in it. */
  const looking = finders.some(finder => (finder.projects.length > 0 || finder.sessions) && !read.has(finderKey(finder)))

  // Every repo the modules offer (`project.repos`: this computer's, a module's accounts'), read at
  // each opening, and again shortly while one is still looking: listed last, so what comes in is
  // under what is shown. One that is no project is offered to be added by the panel that adds one (`project.add`).
  const where = useOptionsAt('project.repos', undefined)
  const adder = useOptionsAt('project.add', undefined)[0]
  const [repos, setRepos] = useState<UiWhereRepo[]>([])
  useEffect(() => {
    if (!open || where.length === 0) return
    let shown = true
    let again: ReturnType<typeof setTimeout> | undefined
    const read = () =>
      void Promise.all(where.map(({ option, host }) => option.repos(host).catch(() => ({ repos: [], loading: false })))).then(answers => {
        if (!shown) return
        setRepos(answers.flatMap(answer => answer.repos))
        if (answers.some(answer => answer.loading)) again = setTimeout(read, REPOS_AGAIN_MS)
      })
    read()
    return () => {
      shown = false
      clearTimeout(again)
    }
  }, [open, where])
  // The repo being added, and the folder it was added at until the projects read again have it: then the page goes to it.
  const [adding, setAdding] = useState<RepoToAdd | null>(null)
  const [addedAt, setAddedAt] = useState<string | null>(null)
  useEffect(() => {
    const project = addedAt !== null ? projects.find(one => one.path === addedAt) : undefined
    if (!project) return
    setAddedAt(null)
    go({ projectId: null, sessionId: null, scope: project.id })
  }, [addedAt, projects, go])

  const label = useProjectLabel()
  const projectOf = (id: string) => {
    const project = projects.find(one => one.id === id)
    return { project, name: label(id, project?.name ?? '') }
  }
  const settings = useSettingsEntries()
  const scopeProject = scope !== null ? projects.find(project => project.id === scope) : undefined
  /** A result as its row, given what waits on the person for the session it opens; `icon` its module's. */
  const resultPlace = (result: UiJumpResult, icon: UiIcon, waits = waitsOn(result, waiting)): Place => {
    const { projectId, opens, name, also, note, date, facts, text } = result
    const project = { id: projectId, name: projectOf(projectId).name }
    const state = jumpState(result.state, waits)
    const Icon = result.icon ?? icon
    return {
      key: resultKey(result),
      mark: state ? <StateCell state={state.mark} /> : iconMark(Icon),
      name,
      ...(also !== undefined ? { also } : {}),
      meta: [scope === null && projectId !== SESSIONS_ID ? project.name : undefined, note],
      about: { kind: 'result', name, icon: Icon, project, state, asks: waits?.detail, date, facts, text },
      to: 'session' in opens ? { projectId, sessionId: opens.session } : { projectId: null, sessionId: null, page: opens.page, ...(opens.path?.length ? { pagePath: opens.path } : {}), scope: projectId },
    }
  }

  // The recent results of each finder as the jump opened, each with its index for a key: `0` stays the row it was while it is open.
  const recentAtOpening = useRef(new Map<string, Place[]>())
  if (!open) recentAtOpening.current.clear()

  const groups = useMemo(() => {
    if (!open) return []
    // What each finder found in the picked project, with what is listed in it too.
    const foundRows = found.map(({ finder, icon, results, for: typedThen, before }) => {
      const rows = results.filter(({ projectId, under }) => scope === null || projectId === scope || under?.includes(scope)).map(result => resultPlace(result, icon))
      // What a read added while this was typed comes under what was shown; typed after it came, it is among the rest.
      const added = (row: Place) => typedThen === query && !before.has(row.key)
      return { finder, rows, group: { label: finder.label, rows: rows.filter(row => !added(row)), later: rows.filter(added), limit: finder.recent ? 20 : 10, typedOnly: true } }
    })
    const known = new Map(found.flatMap(({ icon, results }) => results.map(result => [resultKey(result), { result, icon }] as const)))
    const waitingRows = waiting.flatMap((item): Place[] => {
      if (item.session === undefined) return []
      const key = sessionKey(item.projectId, item.session)
      const own = known.get(key)
      const name = item.title ?? item.words
      // One no module lists is known by what waits on it alone.
      const row = resultPlace(own?.result ?? { projectId: item.projectId, name, opens: { session: item.session } }, own?.icon ?? Blocks, item)
      return [{
        ...row,
        name,
        // Found by what the session's own row is found by (its branch, its request), and by what waits.
        also: [...(row.also ?? []), ...(item.detail !== undefined ? [item.detail] : [])],
        meta: [scope === null ? label(item.projectId, item.projectName) : undefined, item.words],
      }]
    })
    // The sessions last opened, then the others in their finder's order, of the picked project, not the
    // one on the page; one that waits on the person drawn as it waits.
    const waits = new Map(waitingRows.map(place => [place.key, place]))
    const recentRows = foundRows.filter(({ finder }) => finder.recent)
    recentRows.forEach(({ finder, rows }, nth) => {
      const key = finderKey(finder)
      if (rows.length === 0 || recentAtOpening.current.has(key)) return
      const ours = new Map(rows.map(place => [place.key, place]))
      const opened = readOpened().flatMap(key => ours.get(key) ?? [])
      const unique = new Map([...opened, ...rows].filter(place => place.key !== hereKey).map(place => [place.key, place]))
      recentAtOpening.current.set(key, [...unique.values()].slice(0, RECENT_SHOWN).map((place, at) => ({ ...(waits.get(place.key) ?? place), hotkey: String(nth * RECENT_SHOWN + at) })))
    })
    const pageRows: Place[] = [
      ...[{ segment: '', label: 'Overview', icon: LayoutDashboard }, ...pages].map((page): Place => ({
        key: `page:${page.segment}`,
        mark: iconMark(page.icon ?? Blocks),
        name: page.label,
        about: { kind: 'page', name: page.label, icon: page.icon ?? Blocks },
        to: page.segment ? { projectId: null, sessionId: null, page: page.segment } : { projectId: null, sessionId: null },
      })),
      { key: 'page:settings', mark: iconMark(Settings), name: 'Settings', about: { kind: 'page', name: 'Settings', icon: Settings }, to: { projectId: null, sessionId: null, settings: '' } },
    ]
    // Settings' entries: the person's, then each project's tabs, the picked project's alone while one is picked, as its sessions are.
    const entryRow = (entry: SettingsEntry, project?: ProjectSummary): Place => {
      const at = project && { id: project.id, name: label(project.id, project.name) }
      return {
        key: `settings:${entry.id}${at ? `:${at.id}` : ''}`,
        mark: iconMark(entry.icon),
        name: entry.title,
        also: ['Settings', ...(at ? [at.name] : [])],
        ...(at ? { meta: [at.name] } : {}),
        about: { kind: 'result', name: entry.title, icon: entry.icon, project: at, facts: [{ label: 'In', text: 'Settings' }] },
        to: { projectId: null, sessionId: null, settings: entry.id, ...(at ? { settingsItem: at.id } : {}) },
      }
    }
    const settingsRows = [
      ...settings.yours.map(entry => entryRow(entry)),
      ...projects.filter(project => scope === null || project.id === scope).flatMap(project => settings.tabsOf(project).map(entry => entryRow(entry, project))),
    ]
    // Every project, the picked one too, so its keys are the same wherever the jump opens; by the name its mark
    // is drawn from, so a key can be the letters on it.
    const hotkeys = projectHotkeys(projects.map(project => ({ id: project.id, name: label(project.id, project.name), addedAt: project.addedAt })))
    const projectRows = projects.map((project): Place => {
      const name = label(project.id, project.name)
      return {
        key: `project:${project.id}`,
        mark: <ProjectMark project={{ ...project, name }} small />,
        name,
        ...hotkeys.get(project.id),
        about: { kind: 'project', project, name, hotkey: hotkeys.get(project.id)?.hotkey },
        to: { projectId: null, sessionId: null, scope: project.id },
      }
    })
    // A project's repos open it: its own, and those added beside it in its sessions.
    const repoMark = iconMark(FolderGit2)
    const inProjects = projects.flatMap(project =>
      [project.remote, ...(project.repos ?? [])].flatMap((address): Place[] =>
        address === undefined
          ? []
          : [{ key: `repo:${address.toLowerCase()}`, mark: repoMark, name: repoName(address), also: [address], meta: [label(project.id, project.name)], about: { kind: 'repo', name: repoName(address), address, project: { id: project.id, name: label(project.id, project.name) }, icon: FolderGit2 }, to: { projectId: null, sessionId: null, scope: project.id } }],
      ),
    )
    // The others are offered to be added, where something adds them: one here by its folder, one only at an address cloned. An
    // address that is a project's, or that a folder here has, is listed once, as that.
    const listed = new Set([...inProjects.map(place => place.key), ...repos.flatMap(repo => (repo.folder !== undefined && repo.address !== undefined ? [`repo:${repo.address.toLowerCase()}`] : []))])
    const toAdd = adder === undefined ? [] : repos.flatMap((repo): Place[] => {
      if (repo.folder !== undefined) return [{ key: `repo:folder:${repo.folder}`, mark: repoMark, name: repo.label, also: [repo.folder, ...(repo.address !== undefined ? [repo.address] : []), ...(repo.detail !== undefined ? [repo.detail] : [])], meta: ['Add as a project'], about: { kind: 'repo', name: repo.label, folder: repo.folder, address: repo.address, icon: FolderGit2 }, add: { folder: repo.folder } }]
      if (repo.address === undefined || listed.has(`repo:${repo.address.toLowerCase()}`)) return []
      return [{ key: `repo:${repo.address.toLowerCase()}`, mark: iconMark(Cloud), name: repo.label, also: [repo.address, ...(repo.detail !== undefined ? [repo.detail] : [])], meta: ['Not on this computer', 'Add as a project'], about: { kind: 'repo', name: repo.label, address: repo.address, icon: Cloud }, add: { address: repo.address } }]
    })
    // A repository's address pasted is searched for as the rows carry it (`github.com/vikejs/vike`), whatever its form
    // (`https://`, `git@`, a page of it); one no row has is one more to add, by what was pasted, as the project picker adds it.
    const pasted = typedRepository(query)
    const searched = pasted?.address ?? query
    const hasPasted = pasted !== undefined && [...inProjects, ...toAdd].some(place => place.also?.some(text => text.toLowerCase() === pasted.address))
    const pastedRow: Place[] =
      pasted === undefined || hasPasted || adder === undefined
        ? []
        : [{ key: `repo:pasted:${pasted.address}`, mark: iconMark(Cloud), name: repoName(spellingOfRemote(pasted.url) ?? pasted.address), also: [pasted.address], meta: ['Add as a project'], about: { kind: 'repo', name: repoName(spellingOfRemote(pasted.url) ?? pasted.address), address: pasted.address, icon: Cloud }, add: { address: query.trim() } }]
    return jumpGroups<Place>(
      [
        ...recentRows.map(({ finder }) => ({ label: recentLabel(finder), rows: recentAtOpening.current.get(finderKey(finder)) ?? [], limit: RECENT_SHOWN })),
        { label: 'Projects', rows: projectRows, limit: 10 },
        { label: WAITING, rows: waitingRows, limit: 5 },
        ...recentRows.map(({ group }) => group),
        { label: 'Pages', rows: pageRows, limit: 10 },
        { label: 'Settings', rows: settingsRows, limit: 10, typedOnly: true },
        ...foundRows.flatMap(({ finder, group }) => (finder.recent ? [] : [group])),
        { label: 'Repos', rows: [...inProjects, ...toAdd, ...pastedRow], limit: 20 },
      ],
      searched,
    )
    // The places are drawn from what the props say; `label` and `resultPlace` read them too.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, query, found, waiting, pages, settings, projects, scope, hereKey, repos, adder])
  const count = groups.reduce((sum, group) => sum + group.items.length, 0)
  // Two columns beyond a phone, the places' on the left (#2781). The one whose first group is first
  // (a project's key typed puts its group first) comes first in the list, so the highlight starts on
  // that group's first row and ↓ goes down that column, then the other. One with no group is not
  // drawn, so the other has the room it would leave blank (#2965).
  const columns = useMemo(() => {
    const middle = new Set([WAITING, ...recents.flatMap(({ finder }) => [recentLabel(finder), finder.label])])
    const of = (group: (typeof groups)[number]) => (middle.has(group.label) ? 'recent' : 'places')
    const first = groups[0] !== undefined ? of(groups[0]) : 'recent'
    return (first === 'places' ? (['places', 'recent'] as const) : (['recent', 'places'] as const)).map(name => ({ name, groups: groups.filter(group => of(group) === name) })).filter(column => column.groups.length > 0)
  }, [groups, recents])
  const ordered = useMemo(() => columns.flatMap(column => column.groups), [columns])
  // A pick lands on its page, which puts the focus where it puts it; closed without one, the focus is back where it was.
  const picked = useRef(false)
  const marked = useRef<Place | undefined>(undefined)
  const [highlighted, setHighlighted] = useState<Place | undefined>(undefined)
  const close = (next: boolean) => {
    setOpen(next)
    if (next) return
    setQuery('')
  }
  // Back or Forward changes the page under it: it closes, as on Esc, its rows being for the page left (#2864).
  useEffect(() => {
    if (!open) return
    const onPop = () => close(false)
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
    // `close` sets state only: the one of the opening does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  const pick = (place: Place) => {
    picked.current = true
    close(false)
    if (place.add) setAdding(place.add)
    else go(place.to)
  }
  const AddPanel = adder?.option.Panel
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  // ← and → take the highlight to the row beside it in the other column, as ↓ and ↑ pressed until it
  // is there would, so the list moves it, and shows it, as it does for them; each press drawn before
  // the next, as the list starts each from the row it has drawn. On a phone, one column: they move the caret.
  // The list scrolls each row it passes into view: the column left keeps the scroll it had, so the
  // way back finds the row it came from (#2861).
  const across = (event: KeyboardEvent<HTMLInputElement>) => {
    if (!pressed(event, 'otherColumn') || list.current === null || input.current === null || isMobileScreen()) return
    const to = beside(list.current, event.key === 'ArrowRight' ? 1 : -1)
    if (to === undefined) return
    event.preventDefault()
    const options = [...list.current.querySelectorAll<HTMLElement>('[role="option"]')]
    const from = options.findIndex(option => option.hasAttribute('data-highlighted'))
    const key = options.indexOf(to) > from ? 'ArrowDown' : 'ArrowUp'
    const scrolls = [...list.current.querySelectorAll<HTMLElement>('[data-column]')].map(column => [column, column.scrollTop] as const)
    for (let step = 0; step < options.length && !to.hasAttribute('data-highlighted'); step++)
      flushSync(() => input.current?.dispatchEvent(new globalThis.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })))
    for (const [column, top] of scrolls) if (!column.contains(to)) column.scrollTop = top
  }

  return (
    <>
      {adder && AddPanel && adding !== null && (
        <ModuleHostContext.Provider value={adder.host}>
          <AddPanel {...adding} opener={before} onAdded={setAddedAt} onClose={() => setAdding(null)} />
        </ModuleHostContext.Provider>
      )}
      <BaseDialog.Root
        open={open}
        onOpenChange={next => {
          if (next) picked.current = false
          close(next)
        }}
      >
        <BaseDialog.Portal>
          {/* At once, as it opens and as it closes: no fade (#2781). */}
          <BaseDialog.Backdrop className={cn(BACKDROP_CLASS, 'transition-none')} />
          <BaseDialog.Popup
            data-overlay="dialog"
            aria-label="Jump to"
            initialFocus={input}
            finalFocus={() => !picked.current}
            // A click anywhere in the jump but the field leaves the caret in the field, so its keys keep working:
            // one on a column's blank space or scrollbar moved it to the list, which ignores ← and →, one on the
            // details to the jump itself, which ignores every key (#2861). A row's click and the close's still go through.
            onMouseDown={event => {
              if (event.target !== input.current) event.preventDefault()
            }}
            className={cn(
              'jump-popup fixed z-50 flex flex-col overflow-hidden text-card-foreground outline-none',
              // A phone's: under the screen's top, 8 in from its edges.
              'max-md:inset-x-2 max-md:top-2 max-md:rounded-lg max-md:border max-md:border-hairline max-md:bg-card max-md:shadow-lg',
              // Beyond, the whole window (#2781), opaque: nothing of the page under it shows through (#2974).
              'md:inset-0 md:bg-card md:p-1.5',
              // Where no foot is drawn (a phone, a touch screen), the list ends 16 over the box's edge, as it starts under the field.
              'max-md:pb-4 pointer-coarse:pb-4',
            )}
          >
            {/* The frame: 6 of the focus' blue round the window, the colour of where the keys go, its inside corners a card's. */}
            <div aria-hidden className="pointer-events-none absolute inset-1.5 rounded-lg shadow-[0_0_0_1.5rem_var(--color-focus)] max-md:hidden" />
            <Autocomplete.Root
              inline
              open
              mode="none"
              items={ordered}
              value={query}
              onValueChange={setQuery}
              autoHighlight="always"
              itemToStringValue={(place: Place) => place.name}
              onItemHighlighted={(place: Place | undefined) => {
                marked.current = place
                setHighlighted(place)
              }}
            >
              {/* The field's words 16 in and 16 over and under, its glyph on the rows' marks' edge, 12 before the words as before a row's name. */}
              <div className="flex h-13 shrink-0 items-center gap-3 border-b border-hairline px-4">
                <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                <Autocomplete.Input
                  ref={input}
                  // The caret is in the field as it is drawn: Base UI's `initialFocus` moves it a frame later, and a
                  // letter typed in that frame went to the box behind, which kept it and grew its send under the jump.
                  autoFocus
                  aria-label="Jump to"
                  placeholder="Jump to a session, a project, a page or a repo"
                  className="h-5 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-faint-foreground max-md:text-base"
                  onKeyDown={event => {
                    across(event)
                    // Held with Shift, they select what is typed, as in any field: Base UI would mark the first row, or the last.
                    if (event.shiftKey && (event.key === 'Home' || event.key === 'End')) event.preventBaseUIHandler()
                    const place = marked.current
                    // Base UI leaves a key held with ⌘ or Ctrl to the page. A repo to add has no page.
                    if (!place?.to || !pressed(event, 'newTab')) return
                    window.open(hrefOf(place.to), '_blank', 'noopener')
                  }}
                />
                {/* The key that closes it, beside the close, where there are keys. */}
                <span className="hidden md:flex pointer-coarse:hidden">
                  <KeyCaps keys={['Esc']} />
                </span>
                {/* A close to touch or click, pulled out by its own padding so its glyph ends on the inset. */}
                <BaseDialog.Close aria-label="Close" className={cn(buttonVariants({ variant: 'ghost', size: 'icon-bar' }), '-mr-1.5 text-muted-foreground hover:text-foreground')}>
                  <X className="size-4" aria-hidden />
                </BaseDialog.Close>
              </div>
              {/* What a screen reader hears of the list; with nothing in it, the empty line says so. */}
              <Autocomplete.Status className="sr-only">{count === 0 ? '' : count === 1 ? '1 place' : `${count} places`}</Autocomplete.Status>
              {/* Beyond a phone, the columns and the details fill the window, at most 120rem wide. */}
              <div className="flex min-h-0 md:mx-auto md:w-full md:max-w-[120rem] md:flex-1">
                {/* On a phone one height whatever it holds, so the box keeps its size as a person types; beyond, each column scrolls on its own. */}
                {/* The rows' fill 8 in from the box's edges, their marks and the groups' names 16 in, as the field's glyph. */}
                <Autocomplete.List
                  ref={list}
                  className="jump-list min-w-0 flex-1 empty:hidden max-md:h-[min(26rem,60dvh)] max-md:scroll-py-2 max-md:overflow-y-auto max-md:overscroll-contain max-md:p-2 md:flex"
                >
                  {count > 0 &&
                    columns.map(column => (
                      <div
                        key={column.name}
                        data-column={column.name}
                        className={cn('md:min-w-0 md:flex-1 md:scroll-py-2 md:overflow-y-auto md:overscroll-contain md:p-2', column.name === 'places' ? 'md:order-1' : 'md:order-2')}
                      >
                        {column.groups.map(group => (
                          <Autocomplete.Group key={group.label} items={group.items} className="not-last:pb-2">
                            {recents.some(({ finder }) => recentLabel(finder) === group.label) ? (
                              // Whose they are, at the heading's end: the picked project's, else every project's.
                              <div className="flex h-8 items-center justify-between gap-3 px-2 text-xs text-muted-foreground">
                                <Autocomplete.GroupLabel className="font-medium">{group.label}</Autocomplete.GroupLabel>
                                <span data-whose className="flex min-w-0 items-center gap-1.5">
                                  {scopeProject && <ProjectMark project={{ ...scopeProject, name: label(scopeProject.id, scopeProject.name) }} small />}
                                  <span className="truncate">{scopeProject ? label(scopeProject.id, scopeProject.name) : 'All projects'}</span>
                                </span>
                              </div>
                            ) : (
                              <Autocomplete.GroupLabel className="flex h-8 items-center px-2 text-xs font-medium text-muted-foreground">{group.label}</Autocomplete.GroupLabel>
                            )}
                            <Autocomplete.Collection>
                              {(place: Place) => (
                                <Autocomplete.Item
                                  key={place.key}
                                  value={place}
                                  render={place.to ? <a href={hrefOf(place.to)} onClick={inPlace(() => pick(place))} /> : <div onClick={() => pick(place)} />}
                                  // A name too long for one line goes on to a second: 36 high with one line, 56 with two; on a phone 44 and 64.
                                  className="flex cursor-pointer items-start gap-3 rounded-md px-2 py-2 text-sm outline-none select-none max-md:py-3 data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
                                >
                                  {/* The mark and the facts on the name's first line. */}
                                  <span aria-hidden className="flex h-5 w-4 shrink-0 items-center justify-center">
                                    {place.mark}
                                  </span>
                                  {/* What was typed stands out in the name, so a person sees why the row is there. */}
                                  <span data-name className="min-w-0 flex-1 line-clamp-2">
                                    {foundParts(place.name, query).map((part, index) => (part.found ? <strong key={index} className="font-semibold">{part.text}</strong> : part.text))}
                                  </span>
                                  {place.meta?.some(Boolean) && <Facts oneLine facts={place.meta} className="max-w-[45%] shrink-0 text-xs leading-5 text-muted-foreground" />}
                                  {/* Its short key: typed, and Enter goes there. */}
                                  {place.hotkey !== undefined && <KeyCaps keys={[place.hotkey]} />}
                                </Autocomplete.Item>
                              )}
                            </Autocomplete.Collection>
                            {group.more > 0 && <p className="flex h-8 items-center px-2 text-xs text-muted-foreground">{group.more} more: keep typing</p>}
                          </Autocomplete.Group>
                        ))}
                      </div>
                    ))}
                </Autocomplete.List>
                {/* On the rows' edge, where the first row's mark would be. */}
                <Autocomplete.Empty className="flex flex-1 items-start px-4 py-3 text-sm text-muted-foreground empty:hidden max-md:h-[min(26rem,60dvh)]">{looking ? 'Still looking…' : `Nothing matches “${query}”`}</Autocomplete.Empty>
                {/* On a wide screen, on the right, what the highlighted row is, on a grey of its own, apart from the lists; a screen reader has it in the row. */}
                {highlighted !== undefined && count > 0 && (
                  <aside aria-hidden data-details className="hidden w-96 shrink-0 flex-col gap-4 overflow-y-auto border-l border-hairline bg-foreground/4 p-4 xl:flex">
                    <JumpDetails about={highlighted.about} recents={recents.map(({ finder, results }) => ({ label: finder.label, results }))} waiting={waiting} projectOf={projectOf} />
                  </aside>
                )}
              </div>
              {/* On a phone, over the list's last 32 above the box's 16: what goes on under it fades out, so the list says it goes on. Beyond, each column scrolls on its own. */}
              <div aria-hidden className="jump-fade pointer-events-none absolute inset-x-0 bottom-4 hidden h-8 bg-gradient-to-t from-card to-transparent max-md:block" />
              {/* Its keys 16 in from the band's every edge, as the field is in the band at the top. */}
              <div className="flex h-13 shrink-0 items-center gap-4 border-t border-hairline px-4 text-xs text-muted-foreground max-md:hidden pointer-coarse:hidden">
                <span className="flex items-center gap-1.5">
                  <KeyCaps keys={['Enter']} /> Go
                </span>
                <span className="flex items-center gap-1.5">
                  <KeyCaps keys={shortcutKeys('newTab')} /> New tab
                </span>
                <span className="flex items-center gap-1.5">
                  <KeyCaps keys={shortcutKeys('otherColumn')} /> Other column
                </span>
              </div>
            </Autocomplete.Root>
          </BaseDialog.Popup>
        </BaseDialog.Portal>
      </BaseDialog.Root>
    </>
  )
}
