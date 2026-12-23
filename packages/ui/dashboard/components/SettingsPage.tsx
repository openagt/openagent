import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from 'react'
import { ACCOUNTS_SETTINGS, PLUGINS_SETTINGS, PROJECT_SETTINGS, TEAM_SETTINGS, UPDATES_SETTINGS } from '@openagt/hooks/ui'
import { AccountsSettings } from './Accounts.js'
import { ArrowLeft, ArrowUpCircle, Blocks, Keyboard, KeyRound, Palette, Users } from 'lucide-react'
import type { ProjectSummary } from '../../src/index.js'
import { DEFAULT_ORDER, useMountedModules, type MountedSettingsEntry } from '../lib/use-modules.js'

import { useIsMobile } from '../lib/use-mobile.js'
import { AppearanceSettings } from './AppearanceSettings.js'
import { TeamSettings } from './TeamSettings.js'
import { UpdateSettings } from './UpdateSettings.js'
import { UpdateRowStatus } from './UpdateMark.js'
import { SHORTCUTS_ENTRY, ShortcutList } from './ShortcutList.js'
import { ProjectMark } from './ProjectMark.js'
import { PluginsSettings, ProjectPluginsSettings } from './PluginsSettings.js'
import { ModuleSlot, projectsHaving } from './ModulePageView.js'
import { TopBar } from './Panes.js'
import { ShowSidebarButton } from './SidebarToggle.js'
import { buttonVariants } from './ui/button.js'
import { DIALOG_PRESSES_CLASS } from './ui/dialog.js'
import { ScrollArea } from './ui/scroll-area.js'
import { InSection } from './ui/section.js'
import { navRowClass } from './ui/nav-row.js'
import { cn } from '../lib/utils.js'
import { inPlace } from '../lib/in-place.js'
import { useSettingsHref } from '../lib/host-services.js'
import { useShortcut } from '../lib/shortcut.js'
import { useProjectLabel } from '../lib/project-labels.js'
import { SettingsFootContext } from './SettingsRows.js'

// Settings (#958) is a page (his pick, 11-28: option A). The rail stays, its gear marked; the
// column beside it holds Settings' list in place of the sessions; the rest of the window is the
// entry picked. Its address is its own (`/settings/<entry>`, and for a project's entry
// `/settings/<entry>/<project>`, #2638), not the page it was opened from's: "←" at the top of the
// list, Esc and Back go back to that page, or to the Overview when Settings was opened from a link;
// a press on the rail goes where it goes.
//
// The list has two parts. First, with no title: the dashboard's own entries (how it looks, the
// accounts its work goes as) and the entries of the packages that are the computer's or the
// person's (Profile, Notifications, GitHub's users and organizations), in one order by number: the
// dashboard's own stand at 20 to 80, so a package's entry goes before them, between two, or after
// them. Then "Projects": a row for each project, as the rail has them. A project's row opens its
// page, whose entries are tabs in its top bar: the project itself first (General: its name, logo
// and repos, the projects module's entry about each project, with Remove project at its foot), then
// its plugins, then the entries of the packages the project has, each saved in that project's own
// folder, in one order the same way.
//
// On a phone there is no column: the list is the page until an entry is picked, and an entry has
// a way back to it.

/** One entry of the list or of a project's tabs: the dashboard's own, or one a package adds. */
export interface Entry {
  id: string
  /** Its place among its neighbours, lower first: a package's entry says its own, 50 when unsaid. */
  order?: number
  title: string
  icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>
  /** The entry's settings, drawn where it is shown. */
  body: (at: EntryAt) => ReactNode
  /** What its row shows at its end: a status of the entry's (Updates: the version that runs, and whether all is up to date). */
  status?: ReactNode
}

/** What an entry's settings are drawn with. */
interface EntryAt {
  projects: ProjectSummary[]
  /** The page inside the entry a link opened it at; never a project's entry's, whose item is the project. */
  item: string | undefined
  onEntry: SettingsProps['onEntry']
}

export interface SettingsProps {
  /** The entry shown, by id; `''` shows the first one, and on a phone the list. */
  entry: string
  /** A page inside that entry to open, by what the entry knows it as; for a project's entry, the project. */
  openItem?: string | undefined
  /** Show another entry, for a project's entry with the project as `item`; with `''` the list on a phone. */
  onEntry: (id: string, item?: string) => void
  /** Leave Settings, for the page it was opened from, or the Overview when it was opened from a link. */
  onClose: () => void
  /** The project picked on the rail: the one a project's entry opens on when the address names none. */
  scope: string | null
  projects: ProjectSummary[]
  /** Settings is not the page shown: its list is out from the gear, over another page. No row is lit, and each opens its entry. */
  closed?: boolean
}

/**
 * Settings' entries: the person's and this computer's, in the list's order, and each project's tabs: a
 * computer's entry about each project, its plugins, and its own packages' entries. Settings draws them;
 * the jump lists them.
 */
export function useSettingsEntries(): { yours: Entry[]; tabsOf: (project: ProjectSummary) => Entry[] } {
  const sections = useMountedModules().views['settings.section']
  const label = useProjectLabel()
  return useMemo(() => {
    // A part of one of the dashboard's own entries is drawn in it.
    const mounted = sections.filter((section): section is MountedSettingsEntry => section.in === undefined)
    const moduleEntry = (section: MountedSettingsEntry, project: ProjectSummary | null): Entry => {
      const Body = section.View
      return {
        id: section.id,
        ...(section.order !== undefined ? { order: section.order } : {}),
        title: section.title,
        icon: section.icon,
        body: ({ projects, item }) => (
          <ModuleSlot package={section.package} label={`${section.title} settings`}>
            {/* A project's entry is drawn for its project; the person's, for every project that has its package (Skills lists each one's own). The item a link opens it at is the project, so it is the person's entries' alone. */}
            <Body projects={project ? projectsHaving([project.id], [project]) : projectsHaving(section.projects, projects)} {...(!project && item !== undefined ? { item } : {})} />
          </ModuleSlot>
        ),
      }
    }
    // Sorted once more with the dashboard's own: a package's entries are in their order already, and at the same number the dashboard's stands first.
    const byOrder = (a: Entry, b: Entry): number => (a.order ?? DEFAULT_ORDER) - (b.order ?? DEFAULT_ORDER)
    return {
      // The person's and this computer's: a computer's package's own, and a project's package's entry that is the person's (GitHub's users and organizations).
      yours: [...OWN_ENTRIES, ...mounted.filter(section => section.person === true || (section.computer && !section.project)).map(section => moduleEntry(section, null))].sort(byOrder),
      tabsOf: project =>
        [
          { id: PLUGINS_SETTINGS, order: 15, title: 'Plugins', icon: Blocks, body: () => <ProjectPluginsSettings projectId={project.id} name={label(project.id, project.name)} /> },
          ...mounted.filter(section => section.person !== true && (section.computer ? section.project === true : section.projects.includes(project.id))).map(section => moduleEntry(section, project)),
        ].sort(byOrder),
    }
  }, [sections, label])
}

/** What both of Settings' parts read: its entries, the project shown and its tabs, the entry shown. */
function useSettingsModel({ entry, openItem, onEntry, scope, projects, closed = false }: SettingsProps) {
  const phone = useIsMobile()
  const listOnly = phone && entry === ''
  const label = useProjectLabel()
  const settingsHref = useSettingsHref()
  const { yours, tabsOf } = useSettingsEntries()

  // An entry of the person's and a project's tab can share an id (Plugins: every project's, and one project's,
  // #2846): the address naming a project that has the tab is that tab; with none, the person's entry.
  const addressed = projects.find(p => p.id === openItem)
  const ownShown = addressed !== undefined && tabsOf(addressed).some(e => e.id === entry) ? undefined : yours.find(e => e.id === entry)
  // A project's entry is the address's project's, else the rail's, else the first; an entry that project has not shows its first tab.
  const project = ownShown ? null : (addressed ?? projects.find(p => p.id === scope) ?? projects[0] ?? null)
  const tabs = project ? tabsOf(project) : []
  const projectEntry = entry !== '' && projects.some(p => tabsOf(p).some(e => e.id === entry))
  const tab = tabs.find(e => e.id === entry) ?? (projectEntry ? tabs[0] : undefined)
  const current = ownShown ?? tab ?? yours[0]!
  const inProject = tab !== undefined && current === tab && project !== null

  // Each row a link to its entry's address: a Ctrl+click opens it in a new tab.
  const row = (key: string, picked: boolean, href: string, onClick: () => void, mark: ReactNode, title: string, status?: ReactNode) => (
    <li key={key}>
      <a
        href={href}
        aria-current={picked && !closed ? 'page' : undefined}
        onClick={inPlace(onClick)}
        // The sidebar's row. On a phone the list is a page of its own: none is marked, since no entry is open beside it.
        className={cn(navRowClass(picked && !phone && !closed), 'text-left')}
      >
        {mark}
        {/* Beside a status, the name stays whole: the status is what is cut. */}
        <span className={cn('truncate', status !== undefined && 'shrink-0')}>{title}</span>
        {status}
      </a>
    </li>
  )
  const item = (e: Entry) => {
    const Icon = e.icon
    // The entry shown, pressed again, goes nowhere.
    return row(e.id, e === current, settingsHref(e.id), () => (e !== current || listOnly || closed) && onEntry(e.id), <Icon aria-hidden />, e.title, e.status)
  }
  // A project's row opens its page on the tab shown, where that project has it, else on its first.
  const projectRow = (p: ProjectSummary) => {
    const picked = inProject && p.id === project.id
    const next = tabsOf(p)
    const to = (inProject && next.some(e => e.id === current.id) ? current.id : next[0]?.id) ?? PROJECT_SETTINGS
    const open = () => {
      if (picked && !listOnly && !closed) return
      onEntry(to, p.id)
    }
    return row(p.id, picked, settingsHref(to, p.id), open, <ProjectMark project={{ ...p, name: label(p.id, p.name) }} />, label(p.id, p.name))
  }
  // A bar's icon press, pulled out by its own padding so its glyph stands on the bar's inset; a finger's 44 on a phone.
  const iconPress = cn(buttonVariants({ variant: 'ghost', size: 'icon-bar' }), '-ml-1.5 text-muted-foreground hover:text-foreground')

  return { phone, listOnly, label, yours, tabs, project, current, inProject, item, projectRow, iconPress }
}

/** Settings' list: the person's entries, then a row per project. Beside the rail in the column; on a phone, the page while no entry is picked. */
export function SettingsList(props: SettingsProps) {
  const { yours, projects, item, projectRow } = { ...useSettingsModel(props), projects: props.projects }
  return (
    <nav aria-label="Settings" className="flex flex-col gap-4 px-2 pt-2 pb-2">
      {/* Named for a screen reader only: the list starts with them, and needs no title over it. */}
      <section aria-label="You and this computer">
        <ul className="flex flex-col gap-0.5">{yours.map(item)}</ul>
      </section>
      {projects.length > 0 && (
        <section aria-label="Projects">
          <p className="flex h-8 items-center px-2 text-xs font-medium text-faint-foreground">Projects</p>
          <ul className="flex flex-col gap-0.5">{projects.map(projectRow)}</ul>
        </section>
      )}
    </nav>
  )
}

/** The entry shown, Settings' main part: its top bar, a project's tabs in it, its settings and its presses. */
export function SettingsMain(props: SettingsProps) {
  const { entry, openItem, onEntry, onClose } = props
  const model = useSettingsModel(props)
  const settingsHref = useSettingsHref()
  const { phone, listOnly, label, tabs, current, iconPress } = model
  // The project whose page shows, tabs and all; none on an entry of the person's.
  const project = model.inProject ? model.project : null
  // Where an entry's presses go (`SettingsFoot`): under what scrolls, so they hold their place.
  const [foot, setFoot] = useState<HTMLDivElement | null>(null)
  // Opened, the page's title takes the keyboard, as a page's heading does: not the first control of the
  // entry, where the keyboard would land when the page it was opened from had it (the launcher's box).
  const title = useRef<HTMLHeadingElement>(null)
  useEffect(() => title.current?.focus({ preventScroll: true }), [])
  // Left, the keyboard goes back to what opened it (the rail's Settings), when it is still in Settings: before its
  // parts are taken away, so the page it goes back to does not hand the keyboard to its own first control.
  const opener = useRef(document.activeElement)
  useLayoutEffect(
    () => () => {
      const back = opener.current
      const at = document.activeElement
      const inSettings = at === null || at === document.body || title.current?.closest('main')?.contains(at) || at.closest('nav[aria-label="Settings"]') !== null
      if (back instanceof HTMLElement && back.isConnected && back !== document.body && inSettings) back.focus({ preventScroll: true })
    },
    [],
  )
  // Opened with no entry, a computer shows the first, and a project's entry opened with no project
  // shows the one picked where Settings was opened: the address names them, as it names every other.
  const shownId = project?.id
  useEffect(() => {
    if (!phone && entry === '') onEntry(current.id)
    else if (shownId !== undefined && entry === current.id && openItem !== shownId) onEntry(entry, shownId)
  }, [phone, entry, current.id, openItem, shownId, onEntry])
  // Esc leaves Settings, as its "←" does: not while a popup over it takes the key, nor while a field is typed in.
  useShortcut('leaveSettings', onClose)

  const tabBar = project && (
    <nav aria-label={`${label(project.id, project.name)} settings`} className={cn('scrollbar-none flex min-w-0 items-stretch gap-1 overflow-x-auto', phone ? 'h-10 px-2 shadow-[inset_0_-1px_0_var(--color-border)]' : 'h-11')}>
      {tabs.map(e => (
        <a
          key={e.id}
          href={settingsHref(e.id, project.id)}
          aria-current={e === current ? 'page' : undefined}
          onClick={inPlace(() => e !== current && onEntry(e.id, project.id))}
          // A line under the tab shown, on the bar's own line; the words a step quieter on the others.
          className={cn(
            'focus-ring flex shrink-0 items-center border-b-2 px-2 text-sm font-medium whitespace-nowrap transition-colors',
            e === current ? 'border-foreground text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground',
          )}
        >
          {e.title}
        </a>
      ))}
    </nav>
  )

  return listOnly ? (
    // A phone's list: the page, its bar's arrow leaving Settings.
    <div className="flex min-h-0 flex-1 flex-col">
      <TopBar>
        <div className="flex h-11 items-center gap-2 pr-2 pl-4">
          <button type="button" aria-label="Close settings" onClick={onClose} className={iconPress}>
            <ArrowLeft className="size-4" aria-hidden />
          </button>
          <h1 ref={title} tabIndex={-1} className="min-w-0 truncate text-sm font-medium outline-none">Settings</h1>
        </div>
      </TopBar>
      <ScrollArea className="min-h-0 flex-1">
        <SettingsList {...props} />
      </ScrollArea>
    </div>
  ) : (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* The page's top bar, as every page's: its line meets the column's across the window. A project's tabs stand in it, after its name. */}
      <TopBar>
        <div className="flex h-11 items-center gap-2 pr-2 pl-4">
          {phone ? (
            <button type="button" aria-label="All settings" onClick={() => onEntry('')} className={iconPress}>
              <ArrowLeft className="size-4" aria-hidden />
            </button>
          ) : (
            <ShowSidebarButton />
          )}
          <h1 ref={title} tabIndex={-1} className="flex min-w-0 shrink-0 items-center gap-2 text-sm font-medium outline-none">
            {project && <ProjectMark project={{ ...project, name: label(project.id, project.name) }} />}
            <span className="truncate">{project ? label(project.id, project.name) : current.title}</span>
          </h1>
          {!phone && tabBar && <div className="ml-4 min-w-0 self-stretch">{tabBar}</div>}
        </div>
      </TopBar>
      {phone && tabBar}
      {/* What goes on under the foot fades out at the visible end, as under the chat's bar. */}
      <ScrollArea className="min-h-0 flex-1 after:pointer-events-none after:absolute after:inset-x-0 after:bottom-0 after:h-4 after:bg-gradient-to-t after:from-background after:opacity-0 data-[overflow-y-end]:after:opacity-100">
        <div className={cn('max-w-3xl space-y-4', phone ? 'px-4 pt-4 pb-6' : 'px-8 pt-6 pb-8')}>
          {/* Keyed by the project too: an entry's reads and picks are of the project it was drawn for. */}
          <div key={`${current.id}/${project?.id ?? ''}`}>
            <SettingsFootContext.Provider value={foot}>
              <InSection>{current.body({ projects: props.projects, item: current.id === entry ? openItem : undefined, onEntry })}</InSection>
            </SettingsFootContext.Provider>
          </div>
        </div>
      </ScrollArea>
      {/* The entry's presses, under a hairline, on the entry's own edges. */}
      <div className="shrink-0 border-t border-hairline has-[>[data-foot]:empty]:hidden">
        <div ref={setFoot} data-foot className={cn('max-w-3xl', phone ? 'px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))]' : 'px-8 py-4', DIALOG_PRESSES_CLASS)} />
      </div>
    </div>
  )
}

/** The dashboard's own entries: how it looks, the accounts its work goes as, the team that shares this machine, the plugins, OpenAgent's update, the keys. */
const OWN_ENTRIES: Entry[] = [
  {
    id: 'appearance',
    order: 20,
    title: 'Appearance',
    icon: Palette,
    body: () => <AppearanceSettings />,
  },
  {
    // Every account OpenAgent's work goes as (his ask, 11-28: in Settings, not a page of its own).
    id: ACCOUNTS_SETTINGS,
    order: 41,
    title: 'Accounts',
    icon: KeyRound,
    body: () => <AccountsSettings />,
  },
  {
    id: TEAM_SETTINGS,
    order: 42,
    title: 'Team',
    icon: Users,
    body: () => <TeamSettings />,
  },
  {
    id: PLUGINS_SETTINGS,
    order: 45,
    title: 'Plugins',
    icon: Blocks,
    body: ({ projects, onEntry }) => <PluginsSettings projects={projects} onProject={id => onEntry(PLUGINS_SETTINGS, id)} />,
  },
  {
    // Every update of this computer: OpenAgent's own (#2452), and the modules' (the coding agents', #2755).
    id: UPDATES_SETTINGS,
    order: 70,
    title: 'Updates',
    icon: ArrowUpCircle,
    body: () => <UpdateSettings />,
    status: <UpdateRowStatus />,
  },
  {
    id: SHORTCUTS_ENTRY,
    order: 80,
    title: 'Keyboard shortcuts',
    icon: Keyboard,
    body: () => <ShortcutList />,
  },
]
