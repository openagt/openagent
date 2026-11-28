import { useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react'
import { Dialog as BaseDialog } from '@base-ui/react/dialog'
import { PERMISSIONS_SETTINGS, PROJECT_SETTINGS } from '@openagt/hooks/ui'
import { PermissionsSettings } from './Accounts.js'
import { ArrowLeft, Blocks, Keyboard, KeyRound, Palette, Users, X } from 'lucide-react'
import type { ProjectSummary } from '../../src/index.js'
import { DEFAULT_ORDER, useMountedModules, type MountedView } from '../lib/use-modules.js'

import { useIsMobile } from '../lib/use-mobile.js'
import { AppearanceSettings } from './AppearanceSettings.js'
import { TEAM_ENTRY, TeamSettings } from './TeamSettings.js'
import { SHORTCUTS_ENTRY, ShortcutList } from './ShortcutList.js'
import { ProjectMark } from './ProjectMark.js'
import { COMPUTER_PLUGINS_ENTRY, ComputerPluginsSettings, PLUGINS_ENTRY, ProjectPluginsSettings } from './PluginsSettings.js'
import { ModuleSlot, projectsHaving } from './ModulePageView.js'
import { buttonVariants } from './ui/button.js'
import { BACKDROP_CLASS, DIALOG_PRESSES_CLASS } from './ui/dialog.js'
import { ScrollArea } from './ui/scroll-area.js'
import { InSection } from './ui/section.js'
import { navRowClass } from './ui/nav-row.js'
import { cn } from '../lib/utils.js'
import { useProjectLabel } from '../lib/project-labels.js'
import { SettingsFootContext } from './SettingsRows.js'

// Settings (#958): a dialog over the page you are on, a list of entries on the left and the
// picked entry's settings on the right. It opens from the rail's Settings and closes back to the
// page under it; the address carries it (`?settings=<entry>`, and for a project's entry
// `&item=<project>`), so a reload or a link opens it again.
//
// The list has two parts. First, with no title: the dashboard's own entries (how it looks, the
// accounts its work goes as) and the entries of the packages that are the computer's or the
// person's (Profile, Notifications, GitHub's users and organizations), in one order by number: the
// dashboard's own stand at 20 to 80, so a package's entry goes before them, between two, or after
// them. Then "Projects": a row for each project, as the rail has them (his pick, 11-28: each project
// its own place in the list). A project's row opens its page, whose entries are tabs across its
// top: the project itself first (General: its name, logo and repos, the projects module's entry
// about each project, with Remove project at its foot), then its plugins, then the entries of the
// packages the project has, each saved in that project's own folder, in one order the same way.
//
// On a phone the dialog is the whole screen: the list first, then an entry over it, with a way back.

/** One entry of the list or of a project's tabs: the dashboard's own, or one a package adds. */
interface Entry {
  id: string
  /** Its place among its neighbours, lower first: a package's entry says its own, 50 when unsaid. */
  order?: number
  title: string
  icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>
  /** The entry's settings. */
  body: ReactNode
}

export function SettingsDialog({
  entry,
  openItem,
  onEntry,
  onClose,
  scope,
  projects,
}: {
  /** The entry shown, by id; `''` shows the first one, and on a phone the list. */
  entry: string
  /** A page inside that entry to open, by what the entry knows it as; for a project's entry, the project. */
  openItem?: string | undefined
  /** Show another entry, for a project's entry with the project as `item`; with `''` the list on a phone. */
  onEntry: (id: string, item?: string) => void
  onClose: () => void
  /** The project picked on the rail: the one a project's entry opens on when the address names none. */
  scope: string | null
  projects: ProjectSummary[]
}) {
  const mounted = useMountedModules().views['settings.section']
  // Chosen here rather than by `max-md:` classes: a package's stylesheet, loaded after the
  // dashboard's, sets `.flex` again and would beat a class that hides a flex box on a phone.
  const phone = useIsMobile()
  const listOnly = phone && entry === ''
  // Opened, the dialog itself has the focus, not its first entry: a ring there read as a second pick.
  const popup = useRef<HTMLDivElement>(null)
  // Opened by its address, nothing on the page opened it: closed, the focus goes to the page's title, not the page's body.
  const opener = useRef(document.activeElement)
  const finalFocus = (): HTMLElement | true => {
    const title = document.querySelector<HTMLElement>('h1')
    if (opener.current !== document.body || !title) return true
    title.tabIndex = -1
    return title
  }
  const label = useProjectLabel()
  const own = useOwnEntries()

  // Where an entry's presses go (`SettingsFoot`): under what scrolls, so they hold their place.
  const [foot, setFoot] = useState<HTMLDivElement | null>(null)
  const moduleEntry = (section: MountedView<'settings.section'>, project: ProjectSummary | null): Entry => {
    const Body = section.View
    return {
      id: section.id,
      ...(section.order !== undefined ? { order: section.order } : {}),
      title: section.title,
      icon: section.icon,
      body: (
        <ModuleSlot package={section.package} label={`${section.title} settings`}>
          {/* A project's entry is drawn for its project; the item a link opens it at is the project, so it is the person's entries' alone. */}
          <Body projects={project ? projectsHaving([project.id], [project]) : []} {...(!project && openItem !== undefined && section.id === entry ? { item: openItem } : {})} />
        </ModuleSlot>
      ),
    }
  }
  // Sorted once more with the dashboard's own: a package's entries are in their order already, and at the same number the dashboard's stands first.
  const byOrder = (a: Entry, b: Entry): number => (a.order ?? DEFAULT_ORDER) - (b.order ?? DEFAULT_ORDER)
  // The person's and this computer's: a computer's package's own, and a project's package's entry that is the person's (GitHub's users and organizations).
  const yours = [...own, ...mounted.filter(section => section.person === true || (section.computer && !section.project)).map(section => moduleEntry(section, null))].sort(byOrder)
  /** A project's tabs: a computer's entry about each project, its plugins, and its own packages' entries. */
  const tabsOf = (project: ProjectSummary): Entry[] =>
    [
      { id: PLUGINS_ENTRY, order: 15, title: 'Plugins', icon: Blocks, body: <ProjectPluginsSettings projectId={project.id} /> },
      ...mounted.filter(section => section.person !== true && (section.computer ? section.project === true : section.projects.includes(project.id))).map(section => moduleEntry(section, project)),
    ].sort(byOrder)

  const ownShown = yours.find(e => e.id === entry)
  // A project's entry is the address's project's, else the rail's, else the first; an entry that project has not shows its first tab.
  const project = ownShown ? null : (projects.find(p => p.id === openItem) ?? projects.find(p => p.id === scope) ?? projects[0] ?? null)
  const tabs = project ? tabsOf(project) : []
  const projectEntry = entry !== '' && projects.some(p => tabsOf(p).some(e => e.id === entry))
  const tab = tabs.find(e => e.id === entry) ?? (projectEntry ? tabs[0] : undefined)
  const current = ownShown ?? tab ?? yours[0]!
  // Opened with no entry, a computer shows the first: the address names it, as it names every other.
  useEffect(() => {
    if (!phone && entry === '') onEntry(current.id)
  }, [phone, entry, current.id, onEntry])
  const inProject = tab !== undefined && current === tab && project !== null

  const row = (key: string, picked: boolean, onClick: () => void, mark: ReactNode, title: string) => (
    <li key={key}>
      <button
        type="button"
        aria-current={picked ? 'page' : undefined}
        onClick={onClick}
        // The sidebar's row. On a phone the list is a page of its own: none is marked, since no entry is open beside it.
        className={cn(navRowClass(picked && !phone), 'text-left')}
      >
        {mark}
        <span className="truncate">{title}</span>
      </button>
    </li>
  )
  const item = (e: Entry) => {
    const Icon = e.icon
    // The entry shown, pressed again, goes nowhere.
    return row(e.id, e === current, () => (e !== current || listOnly) && onEntry(e.id), <Icon aria-hidden />, e.title)
  }
  // A project's row opens its page on the tab shown, where that project has it, else on its first.
  const projectRow = (p: ProjectSummary) => {
    const shown = inProject && p.id === project.id
    const open = () => {
      if (shown && !listOnly) return
      const next = tabsOf(p)
      onEntry((inProject && next.some(e => e.id === current.id) ? current.id : next[0]?.id) ?? PROJECT_SETTINGS, p.id)
    }
    return row(p.id, shown, open, <ProjectMark project={{ ...p, name: label(p.id, p.name) }} />, label(p.id, p.name))
  }
  // A bar's icon press, pulled out by its own padding so its glyph stands on the dialog's inset; a finger's 44 on a phone.
  const iconPress = cn(buttonVariants({ variant: 'ghost', size: 'icon-bar' }), 'text-muted-foreground hover:text-foreground')

  return (
    <BaseDialog.Root open onOpenChange={open => !open && onClose()}>
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className={BACKDROP_CLASS} />
        <BaseDialog.Popup
          data-overlay="dialog"
          ref={popup}
          initialFocus={popup}
          finalFocus={finalFocus}
          className={cn(
            'fixed z-50 flex overflow-hidden bg-card text-card-foreground outline-none',
            // It arrives as every dialog does: grown in over 180ms, gone in 120ms; on a phone, up from below.
            'transition-[opacity,scale,translate] duration-180 data-[ending-style]:duration-120 data-[starting-style]:opacity-0 data-[ending-style]:opacity-0',
            phone
              ? 'inset-0 data-[starting-style]:translate-y-8 data-[ending-style]:translate-y-8'
              : 'top-1/2 left-1/2 h-[min(42.5rem,calc(100dvh-3rem))] w-[min(60rem,calc(100vw-3rem))] -translate-x-1/2 -translate-y-1/2 rounded-lg border border-hairline shadow-lg data-[starting-style]:scale-97 data-[ending-style]:scale-97',
          )}
        >
          {/* On a phone the list is the whole dialog until an entry is picked, and an entry the whole dialog after. */}
          {(!phone || listOnly) && (
            <nav aria-label="Settings" className={cn('flex shrink-0 flex-col gap-4 overflow-y-auto bg-sidebar px-2 pb-2', phone ? 'w-full' : 'w-56 border-r border-hairline pt-2')}>
              {/* The phone's top bar: its words and its close glyph on the screen's 16 inset. */}
              {phone && (
                <div className="flex h-12 shrink-0 items-center justify-between pl-2">
                  <BaseDialog.Title className="text-base font-semibold">Settings</BaseDialog.Title>
                  <BaseDialog.Close aria-label="Close settings" className={cn(iconPress, 'mr-0.5')}>
                    <X className="size-4" aria-hidden />
                  </BaseDialog.Close>
                </div>
              )}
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
          )}
          {!listOnly && (
            // With no presses at its foot, the entry ends on the dialog's inset, as it begins under the head: what is cut at
            // the scroll edge fades out there, never on the window's own edge.
            <div className={cn('group/frame flex min-w-0 flex-1 flex-col', phone ? 'has-[>[data-foot]:empty]:pb-[max(1rem,env(safe-area-inset-bottom))]' : 'has-[>[data-foot]:empty]:pb-6')}>
              {/* The dialog's head on its one inset, as every dialog's (ui/dialog.tsx): 24 on a computer, a phone's top bar on a phone. */}
              <div className={cn('flex shrink-0 items-center gap-2', phone ? 'h-12 px-4' : 'h-6 box-content px-6 pt-4.5 pb-4')}>
                {phone && (
                  <button type="button" aria-label="All settings" onClick={() => onEntry('')} className={cn(iconPress, '-ml-1.5')}>
                    <ArrowLeft className="size-4" aria-hidden />
                  </button>
                )}
                {/* The entry's title; a project's page is the project's, its mark before its name, and its entries the tabs under it. */}
                <BaseDialog.Title className="flex min-w-0 flex-1 items-center gap-2 text-base font-semibold">
                  <span className="sr-only">Settings</span>
                  {inProject && <ProjectMark project={{ ...project, name: label(project.id, project.name) }} className="size-6" />}
                  <span className="truncate">{inProject ? label(project.id, project.name) : current.title}</span>
                </BaseDialog.Title>
                <BaseDialog.Close aria-label="Close settings" className={cn(iconPress, '-my-1 -mr-1.5')}>
                  <X className="size-4" aria-hidden />
                </BaseDialog.Close>
              </div>
              {inProject && (
                // Each tab's words on the dialog's inset, as the entry under them: the bar's own padding less the tab's.
                <nav aria-label={`${label(project.id, project.name)} settings`} className={cn('scrollbar-none flex shrink-0 gap-1 overflow-x-auto border-b border-hairline', phone ? 'px-2' : 'px-4')}>
                  {tabs.map(e => (
                    <button
                      key={e.id}
                      type="button"
                      aria-current={e === current ? 'page' : undefined}
                      onClick={() => e !== current && onEntry(e.id, project.id)}
                      // A line under the tab shown, on the bar's hairline; the words a step quieter on the others.
                      className={cn(
                        'focus-ring -mb-px shrink-0 rounded-t-md border-b-2 px-2 pt-1 pb-2 text-sm font-medium whitespace-nowrap transition-colors',
                        e === current ? 'border-foreground text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {e.title}
                    </button>
                  ))}
                </nav>
              )}
              {/* `peer/entry`: what goes on under the foot fades out at the body's visible end, as under the chat's bar; on a
                  phone over 32, as the Subagents list's foot, so the fade reaches past the gap between two rows. */}
              <ScrollArea className={cn('peer/entry min-h-0 flex-1 after:pointer-events-none after:absolute after:inset-x-0 after:bottom-0 after:h-4 after:bg-gradient-to-t after:from-card after:opacity-0 data-[overflow-y-end]:after:opacity-100', phone && 'after:h-8')}>
                <div className={cn('space-y-4', phone ? 'px-4 pt-2 pb-4' : 'px-6 pb-6', inProject && (phone ? 'pt-4' : 'pt-5'), 'group-has-[>[data-foot]:empty]/frame:pb-0')}>
                  {/* Keyed by the project too: an entry's reads and picks are of the project it was drawn for. */}
                  <div key={`${current.id}/${inProject ? project.id : ''}`}>
                    <SettingsFootContext.Provider value={foot}>
                      {/* Under the entry's title, a section is a group of it. */}
                      <InSection>{current.body}</InSection>
                    </SettingsFootContext.Provider>
                  </div>
                </div>
              </ScrollArea>
              {/* The entry's presses on the dialog's inset, under a hairline, as every dialog's foot. */}
              <div ref={setFoot} data-foot className={cn('shrink-0 border-t border-hairline empty:hidden', phone ? 'px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))]' : 'px-6 pt-4 pb-6', DIALOG_PRESSES_CLASS)} />
            </div>
          )}
        </BaseDialog.Popup>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  )
}

/** The dashboard's own entries: how it looks, the accounts its work goes as, the team that shares this machine, the plugins, the keys. */
function useOwnEntries(): Entry[] {
  return [
    {
      id: 'appearance',
      order: 20,
      title: 'Appearance',
      icon: Palette,
      body: <AppearanceSettings />,
    },
    {
      // Every account OpenAgent's work goes as (his ask, 11-28: in Settings, not a page of its own).
      id: PERMISSIONS_SETTINGS,
      order: 41,
      title: 'Permissions',
      icon: KeyRound,
      body: <PermissionsSettings />,
    },
    {
      id: TEAM_ENTRY,
      order: 42,
      title: 'Team',
      icon: Users,
      body: <TeamSettings />,
    },
    {
      id: COMPUTER_PLUGINS_ENTRY,
      order: 45,
      title: 'Plugins',
      icon: Blocks,
      body: <ComputerPluginsSettings />,
    },
    {
      id: SHORTCUTS_ENTRY,
      order: 80,
      title: 'Keyboard shortcuts',
      icon: Keyboard,
      body: <ShortcutList />,
    },
  ]
}

