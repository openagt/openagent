import { createContext, useContext, useEffect, useMemo, useState, type ComponentType } from 'react'
import { flushSync } from 'react-dom'
import { CARD_ORDER, RENDER_KINDS, UPDATES_SETTINGS } from '../module/places.js'
import { onModules, type DashboardModule } from '../rpc/modules.js'
import type { ActionPlace, OptionPlace, RenderKind, RenderKinds, UiAction, UiActionAt, UiModuleDefinition, UiOption, UiRender, UiSettingsEntry, UiSettingsPart, UiTextRender, UiView, ViewPlace } from '../module/index.js'
import type { UiSessions } from '../module/session-pages.js'
import { storedAnswer, usePolled } from './use-async.js'
import { knowModuleReads } from './rpc.js'
import { isOutdated, reloadOutdated } from './build-watch.js'
import { pluginsAgain } from './plugins-switched.js'
import { isPageSegment, SESSIONS_ID } from '../../src/project-address.js'

/**
 * Where a thing a module brings came from: its package, the projects that have it, whether the
 * sessions with no project have it too, and whether the package is this computer's rather than a
 * project's.
 */
interface Of {
  package: string
  /** The module's name, as its Node part's: what an item it says needs the person names it by (`Attention.module`). */
  module?: string
  projects: string[]
  sessions?: true
  computer?: true
}

/** A thing a module brings, as the shell mounts it: the thing, plus where it came from. */
export type Mounted<Brought> = Brought & Of

/** The view at `place`, as the shell mounts it. */
export type MountedView<P extends ViewPlace> = Mounted<Extract<UiView, { place: P }>>
/** An entry of Settings of a module's own, as the shell mounts it. */
export type MountedSettingsEntry = Extract<MountedView<'settings.section'>, UiSettingsEntry>
/** A module's part of the dashboard's own Settings entry `In`, as the shell mounts it. */
export type MountedSettingsPart<In extends UiSettingsPart['in']> = Extract<MountedView<'settings.section'>, { in: In }>
/** The action at `place`, as the shell mounts it. */
export type MountedAction<P extends ActionPlace> = Mounted<UiActionAt<P>>
/** The option at `place`, as the shell mounts it. */
export type MountedOption<P extends OptionPlace> = Mounted<Extract<UiOption, { place: P }>>

/** The place of an entry that names none: a Settings entry, an option. A card's is {@link CARD_ORDER}'s `RARELY`. */
export const DEFAULT_ORDER = 50

/**
 * What the installed modules bring, once loaded (#2394): each UI hook's entries, by place, in the
 * order the place draws them.
 */
export interface MountedModules {
  /**
   * The views, by place: the pages (a word two modules claim going to the first), the Overview's
   * cards and line and the Settings entries by their `order` then their package, the panes, the
   * what this computer's modules draw over every page, and the usage
   * bar's line (the first module's that has one); every other place by its entries' `order` where they say one,
   * else in package order. Actions and options by
   * their `order`, then their package.
   */
  views: { [P in ViewPlace]: MountedView<P>[] }
  actions: { [P in ActionPlace]: MountedAction<P>[] }
  options: { [P in OptionPlace]: MountedOption<P>[] }
  /** How each kind of content looks: the first module's for a kind. */
  renders: Mounted<UiRender>[]
  /** The pages of sessions: the first module of this computer's that has them. */
  sessions?: Mounted<UiSessions>
  /** True once the module list was read and every module in it imported or skipped. */
  loaded: boolean
}

/** The dashboard's own places, each there with nothing in it; one a package declares is there once a module fills it. */
const VIEW_PLACES: readonly ViewPlace[] = ['app.page', 'app.sidebar', 'app.overlay', 'app.banner', 'overview.card', 'settings.section', 'sidebar.project', 'rail.press']
const ACTION_PLACES: readonly ActionPlace[] = ['project.menu', 'attention.fix']
const OPTION_PLACES: readonly OptionPlace[] = ['project.repos', 'project.add', 'jump.places']

/** Nothing mounted at any place. */
function nothingAt(loaded: boolean): MountedModules {
  return {
    views: Object.fromEntries(VIEW_PLACES.map(place => [place, []])) as unknown as MountedModules['views'],
    actions: Object.fromEntries(ACTION_PLACES.map(place => [place, []])) as unknown as MountedModules['actions'],
    options: Object.fromEntries(OPTION_PLACES.map(place => [place, []])) as unknown as MountedModules['options'],
    renders: [],
    loaded,
  }
}

const NOTHING_MOUNTED: MountedModules = nothingAt(false)

/** What is mounted when the modules bring only `parts`, at their places; loaded unless said. For the shell's tests and the modules'. */
export function mountedOf(
  parts: { views?: { [P in ViewPlace]?: MountedView<P>[] }; actions?: { [P in ActionPlace]?: MountedAction<P>[] }; options?: { [P in OptionPlace]?: MountedOption<P>[] }; renders?: Mounted<UiRender>[]; sessions?: Mounted<UiSessions>; loaded?: boolean } = {},
): MountedModules {
  const nothing = nothingAt(parts.loaded ?? true)
  return {
    ...nothing,
    views: { ...nothing.views, ...parts.views },
    actions: { ...nothing.actions, ...parts.actions },
    options: { ...nothing.options, ...parts.options },
    ...(parts.renders ? { renders: parts.renders } : {}),
    ...(parts.sessions ? { sessions: parts.sessions } : {}),
  }
}

/** Each module's browser part, imported once per page load, by URL; a module that fails to load is skipped, or reloads a page of an old build. */
const imported = new Map<string, Promise<UiModuleDefinition | undefined>>()
/** The same, once imported (or skipped). */
const importedBy = new Map<string, UiModuleDefinition | undefined>()

function load(url: string): Promise<UiModuleDefinition | undefined> {
  let loading = imported.get(url)
  if (!loading) {
    loading = import(/* @vite-ignore */ url).then(
      (loaded: { default?: UiModuleDefinition }) => {
        const definition = loaded.default
        if (!definition || typeof definition !== 'object' || !definition.hooks || typeof definition.hooks !== 'object') return undefined
        return definition
      },
      (error: unknown) => {
        console.warn(`[openagent] the module at ${url} did not load:`, error)
        // On a page OpenAgent was updated under, the module's part of the old build may be gone: the page reloads into the new one.
        reloadOutdated()
        return undefined
      },
    )
    imported.set(url, loading)
    void loading.then(definition => void importedBy.set(url, definition))
  }
  return loading
}

/**
 * Where the page's one sheet of classes is served for a set of modules: the dashboard's own and
 * every listed module's, compiled together by OpenAgent (src/dashboard/page-styles.ts), so
 * Tailwind alone orders every class on the page. The address names the dashboard's build and each
 * module's version, so a browser keeps each set's sheet for good.
 */
function pageSheetUrl(modules: readonly DashboardModule[]): string {
  const asked = new URLSearchParams({ v: String(import.meta.env.OPENAGENT_CLASSES ?? '') })
  for (const module of modules) asked.append('m', module.url)
  return `/_styles/page.css?${asked}`
}

/** The page sheets fetched this page load, by address; one that fails to load is left out, with a warning. */
const sheets = new Map<string, Promise<CSSStyleSheet | undefined>>()
/** The same, once fetched (or left out). */
const sheetBy = new Map<string, CSSStyleSheet | undefined>()

function pageSheet(url: string): Promise<CSSStyleSheet | undefined> {
  let loading = sheets.get(url)
  if (!loading) {
    loading = fetch(url)
      .then(async response => {
        if (!response.ok) throw new Error(`${response.status} ${await response.text()}`)
        return new CSSStyleSheet().replace(await response.text())
      })
      .catch((error: unknown) => {
        console.warn(`[openagent] the page sheet at ${url} did not load:`, error)
        return undefined
      })
    sheets.set(url, loading)
    void loading.then(sheet => void sheetBy.set(url, sheet))
  }
  return loading
}

/** Adopts `sheet` as the page sheet, after the dashboard's own, in place of the one before. */
function adopt(sheet: CSSStyleSheet | undefined): void {
  if (!sheet || document.adoptedStyleSheets.includes(sheet)) return
  const pageSheets = new Set(sheetBy.values())
  document.adoptedStyleSheets = [...document.adoptedStyleSheets.filter(each => !pageSheets.has(each)), sheet]
}

const NO_MODULES: DashboardModule[] = []

/** The key the module list is remembered under, for the next visit too. */
const MODULES_KEY = 'modules'

/**
 * Has the browser fetch and compile the modules of the last visit's list while the page still waits
 * for what it draws (who is signed in): it runs none of them, and one no longer there is no error.
 * {@link useModules} imports them moments later, and a session's page waits for its module's code.
 */
export function preloadModules(): void {
  const modules = storedAnswer(MODULES_KEY)?.value
  if (!Array.isArray(modules)) return
  for (const { url } of modules as DashboardModule[]) document.head.append(Object.assign(document.createElement('link'), { rel: 'modulepreload', href: url }))
}

/** The order cards and Settings entries are drawn in: by `order` (`unsaid` for one that names none), then by package name. */
export function byMountOrder(a: { order?: number; package: string }, b: { order?: number; package: string }, unsaid = DEFAULT_ORDER): number {
  return (a.order ?? unsaid) - (b.order ?? unsaid) || a.package.localeCompare(b.package)
}

/**
 * What the registered projects' modules fill (#1774, #2394): each UI hook's entries at their
 * places, as {@link MountedModules} orders them, each carrying the package it came from and the
 * projects that have it. `loaded` is false until the module list has
 * been read and every module in it imported, so the shell can tell "no such page" from "not
 * loaded yet"; what a module brings is there as soon as that module is imported, so a card is not
 * kept waiting for another package's code. A change of `reloadKey`, and a plugin switched in Settings, read the list again at once;
 * what is mounted stays until it answers. The list is kept for the next visit too, so a page
 * opened again imports the modules at once.
 *
 * The page runs the modules of its own build only (#3466): one OpenAgent was updated under keeps
 * those it has until it loads anew (`build-watch.ts`), as the new ones call what its shell lacks.
 */
export function useModules(reloadKey = 0): MountedModules {
  const { value: modules, state: listState } = usePolled(onModules, NO_MODULES, 30_000, [reloadKey], { remember: MODULES_KEY, stored: true }, pluginsAgain)
  const listed = listState !== 'unknown'
  const [state, setState] = useState<MountedModules>(NOTHING_MOUNTED)
  useEffect(() => {
    if (!listed) return
    if (isOutdated() && (state.loaded || reloadOutdated())) return
    // Before any module's code calls its server part: which of those calls a page asks once at a time.
    knowModuleReads(modules)
    // No module, no sheet of theirs to wait for.
    const sheetUrl = modules.length > 0 ? pageSheetUrl(modules) : undefined
    // Read again with every module imported already (the list is polled): mounted at once, in one go.
    if (modules.every(module => importedBy.has(module.url)) && (!sheetUrl || sheetBy.has(sheetUrl))) {
      if (sheetUrl) adopt(sheetBy.get(sheetUrl))
      setState(was => steady(was, mount(modules.map(module => ({ module, definition: importedBy.get(module.url) })), true)))
      return
    }
    let live = true
    let sheetIn = !sheetUrl
    const definitions = new Map<DashboardModule, UiModuleDefinition | undefined>()
    // A module is drawn once its code and the sheet with its classes are both in, never before its classes are.
    // What came in by the next frame is drawn in one go: a page opened again has every module's code
    // in the browser's cache, and drawing the whole page once per module (twenty times) held the
    // answers that had come in meanwhile, and the modules' own reads, for half a second.
    let drawing: (() => void) | undefined
    const draw = () => {
      drawing = undefined
      if (!live) return
      // In the list's order, whichever came first: a package's place never depends on how fast its code came.
      const imported = modules.filter(each => definitions.has(each)).map(each => ({ module: each, definition: definitions.get(each) }))
      // In the task of the commit that draws the modules, so no frame shows them without it.
      if (sheetUrl) adopt(sheetBy.get(sheetUrl))
      flushSync(() => setState(was => steady(was, mount(imported, imported.length === modules.length))))
    }
    const show = () => {
      if (!live || !sheetIn || definitions.size === 0 || drawing) return
      drawing = beforeNextFrame(draw)
    }
    if (sheetUrl)
      void pageSheet(sheetUrl).then(() => {
        sheetIn = true
        show()
      })
    for (const module of modules) {
      void load(module.url).then(definition => {
        if (!live) return
        definitions.set(module, definition)
        show()
      })
    }
    return () => {
      live = false
      drawing?.()
    }
  }, [modules, listed])
  return state
}

/** How long a draw waits for a frame at most: a tab not shown draws none, and its modules are mounted all the same. */
const FRAME_AT_MOST_MS = 50

/** Call `then` once, before the next frame is drawn, or after {@link FRAME_AT_MOST_MS} when no frame comes; the answer cancels it. */
function beforeNextFrame(then: () => void): () => void {
  let done = false
  const once = (): void => {
    if (done) return
    done = true
    cancelAnimationFrame(frame)
    clearTimeout(timer)
    then()
  }
  const frame = requestAnimationFrame(once)
  const timer = setTimeout(once, FRAME_AT_MOST_MS)
  return () => {
    done = true
    cancelAnimationFrame(frame)
    clearTimeout(timer)
  }
}

/**
 * `next`, keeping each place's list of `was` where it holds the same entries: a module coming in,
 * or the module list read again unchanged, leaves the other places as they were, so what is read
 * off a place's list (the repos the modules offer, `project.repos`) is not read again for it. A
 * page's load mounts the modules one by one, and every list made anew had each such read asked
 * again, once per module.
 */
export function steady(was: MountedModules, next: MountedModules): MountedModules {
  const views = steadyPlaces(was.views, next.views)
  const actions = steadyPlaces(was.actions, next.actions)
  const options = steadyPlaces(was.options, next.options)
  const renders = steadyList(was.renders, next.renders)
  const sessions = was.sessions && next.sessions && sameEntry(was.sessions, next.sessions) ? was.sessions : next.sessions
  if (views === was.views && actions === was.actions && options === was.options && renders === was.renders && sessions === was.sessions && next.loaded === was.loaded) return was
  return { views, actions, options, renders, ...(sessions ? { sessions } : {}), loaded: next.loaded }
}

/** `next`'s lists by place, each kept as `was` had it where it holds the same entries; `was` itself where every one is. */
function steadyPlaces<Places extends object>(was: Places, next: Places): Places {
  const before = was as Record<string, object[]>
  const kept = Object.fromEntries(Object.entries(next as Record<string, object[]>).map(([place, list]) => [place, steadyList(before[place] ?? [], list)]))
  const places = Object.keys(kept)
  return places.length === Object.keys(before).length && places.every(place => kept[place] === before[place]) ? was : (kept as Places)
}

function steadyList<Entry extends object>(was: Entry[], next: Entry[]): Entry[] {
  return was.length === next.length && was.every((entry, at) => sameEntry(entry, next[at]!)) ? was : next
}

/** The same entry of the same module: each of its fields the same, the projects that have it the same ones. */
function sameEntry(a: object, b: object): boolean {
  const one = a as Record<string, unknown>
  const other = b as Record<string, unknown>
  const keys = Object.keys(one)
  return (
    keys.length === Object.keys(other).length &&
    keys.every(key => {
      const [x, y] = [one[key], other[key]]
      return x === y || (key === 'projects' && Array.isArray(x) && Array.isArray(y) && x.length === y.length && x.every((id, at) => id === y[at]))
    })
  )
}

/** What the modules imported so far bring, in the list's order; `loaded` once every one of the list is. */
function mount(loadedModules: { module: DashboardModule; definition: UiModuleDefinition | undefined }[], loaded: boolean): MountedModules {
  const mounted = nothingAt(loaded)
  const views = mounted.views as Record<string, Mounted<UiView>[]>
  const actions = mounted.actions as Record<string, Mounted<UiAction>[]>
  const options = mounted.options as Record<string, Mounted<UiOption>[]>
  for (const { module, definition } of loadedModules) {
    if (!definition) continue
    const of: Of = { package: module.package, module: definition.name, projects: module.projects, ...(module.sessions ? { sessions: true as const } : {}), ...(module.computer ? { computer: true as const } : {}) }
    for (const view of definition.hooks['ui.view'] ?? []) {
      const at = (views[view.place] ??= [])
      if (view.place === 'app.page' && (!isPageSegment(view.id) || at.some(page => page.id === view.id))) continue
      // A page is of projects: a plugin on in none of them, there for the sessions with no project alone, adds none.
      if (view.place === 'app.page' && !of.computer && of.projects.length === 0) continue
      // Only a module of this computer's draws over every page, and has updates of this computer: a project's package does not put things on every page.
      if ((view.place === 'app.overlay' || view.place === 'app.banner' || view.place === 'rail.press' || (view.place === 'settings.section' && view.in === UPDATES_SETTINGS)) && !of.computer) continue
      // The sidebar has one project select: the first module's.
      if (view.place === 'sidebar.project' && at.length > 0) continue
      at.push({ ...view, ...of })
    }
    for (const action of definition.hooks['ui.action'] ?? []) (actions[action.place] ??= []).push({ ...action, ...of })
    for (const option of definition.hooks['ui.option'] ?? []) (options[option.place] ??= []).push({ ...option, ...of })
    const sessions = definition.hooks['ui.sessions']
    if (sessions && of.computer) mounted.sessions ??= { ...sessions, ...of }
    for (const render of definition.hooks['ui.render'] ?? []) if (!mounted.renders.some(each => each.kind === render.kind)) mounted.renders.push({ ...render, ...of })
  }
  // Numbers, not a list the shell keeps: a third package sits between two others without the shell knowing it exists.
  // The entries of the other places say no order, and stay in the order the modules are loaded.
  for (const [place, at] of Object.entries(views)) if (place !== 'app.page' && at.some(view => 'order' in view && view.order !== undefined)) at.sort((a, b) => byMountOrder(a, b, place === 'overview.card' ? CARD_ORDER.RARELY : DEFAULT_ORDER))
  // The pages by their own order alone: at the same order they stay in the order the modules are loaded.
  const pages = views['app.page'] as MountedView<'app.page'>[]
  pages.sort((a, b) => (a.order ?? DEFAULT_ORDER) - (b.order ?? DEFAULT_ORDER))
  for (const at of [...Object.values(actions), ...Object.values(options)]) at.sort(byMountOrder)
  return mounted
}

/** How content of a kind drawn from props of its own looks, as the shell mounted it. */
export type MountedRender<K extends RenderKind> = Mounted<{ kind: K; Render: ComponentType<RenderKinds[K]> }>

/**
 * How content of `kind` looks in the project `projectId` (the sessions with no project at
 * {@link SESSIONS_ID}), or on a page of no project: the first module's that is on there and draws
 * it, or none. A module of the computer's draws it everywhere.
 */
export function renderFor<K extends RenderKind>({ renders }: MountedModules, kind: K, projectId?: string): MountedRender<K> | undefined {
  const render = renders.find(
    each => each.kind === kind && (each.computer === true || (projectId !== undefined && (each.projects.includes(projectId) || (projectId === SESSIONS_ID && each.sessions === true)))),
  )
  return render as MountedRender<K> | undefined
}

/**
 * How a fenced block of `language` looks: the first module's that names its language; none, or
 * one with no `Render` (content the module shows elsewhere), for a block drawn as code.
 */
export function blockRender({ renders }: MountedModules, language: string): Mounted<UiTextRender> | undefined {
  if ((RENDER_KINDS as readonly string[]).includes(language)) return undefined
  return renders.find(each => each.kind === language) as Mounted<UiTextRender> | undefined
}

/** The languages of the fenced blocks a module shows elsewhere, which the chat leaves out where it does: ask's question block. */
export function blocksShownElsewhere({ renders }: MountedModules): string[] {
  return renders.flatMap(each => (!(RENDER_KINDS as readonly string[]).includes(each.kind) && !each.Render ? [each.kind] : []))
}

/**
 * A text without its fenced blocks of `languages`: closed ones, and one still being written, which
 * has no closing fence yet, so what it holds never scrolls by while the agent types it.
 */
export function withoutBlocks(text: string, languages: readonly string[]): string {
  if (languages.length === 0) return text.trim()
  const tags = languages.map(language => language.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')
  return text.replace(new RegExp('```(?:' + tags + ')\\b[\\s\\S]*?(```|$)', 'g'), '').trim()
}

/**
 * The mounted modules, for any component in the shell (#1774): the shell reads them once with
 * {@link useModules} and provides them here, so a page deep in the tree finds their parts
 * without the shell threading them through every prop. Outside the provider there are no modules
 * to wait for: nothing mounted, and loaded, so a text is drawn as written there.
 */
export const ModulesContext = createContext<MountedModules>(nothingAt(true))

/** What the installed modules bring, as the shell mounted it. */
export function useMountedModules(): MountedModules {
  return useContext(ModulesContext)
}

/** The modules' parts of the dashboard's own Settings entry `entry` among `views`, in their order: the same list as long as the mounted views are. */
export function useSettingsParts<In extends UiSettingsPart['in']>({ views }: Pick<MountedModules, 'views'>, entry: In): MountedSettingsPart<In>[] {
  const sections = views['settings.section']
  return useMemo(() => sections.filter((section): section is MountedSettingsPart<In> => section.in === entry), [sections, entry])
}

/** Where the modules' pages the sidebar listed are kept in this browser, for the next load's first frame. */
const LISTED_PAGES_KEY = 'openagent:listed-pages'

/** A module's page as the sidebar lists it: before its module is imported, without its icon. */
export type ListedPage = Pick<MountedView<'app.page'>, 'id' | 'label' | 'projects'> & Partial<Pick<MountedView<'app.page'>, 'icon' | 'computer' | 'unlisted'>>

/** Whether a picked project shows a module's page: one of the packages it has, or of this computer's, which is every project's. */
export function pageIn(page: Pick<ListedPage, 'projects' | 'computer'>, projectId: string): boolean {
  return page.computer === true || page.projects.includes(projectId)
}

/**
 * The pages the sidebar lists: the imported ones, and until every module is, those of the last load;
 * null until then in a browser that kept none, where the pages are not known yet.
 */
export function useListedPages({ views, loaded }: MountedModules): readonly ListedPage[] | null {
  const pages = views['app.page']
  const [last] = useState(readListedPages)
  useEffect(() => {
    if (!loaded) return
    try {
      globalThis.localStorage?.setItem(LISTED_PAGES_KEY, JSON.stringify(pages.map(({ id, label, projects, computer, unlisted }) => ({ id, label, projects, ...(computer ? { computer } : {}), ...(unlisted ? { unlisted } : {}) }))))
    } catch {
      // No room, or no storage: the next load lists the pages once they are imported.
    }
  }, [pages, loaded])
  return loaded ? pages : last
}

function readListedPages(): ListedPage[] | null {
  try {
    const kept = globalThis.localStorage?.getItem(LISTED_PAGES_KEY)
    if (kept == null) return null
    const listed: unknown = JSON.parse(kept)
    return Array.isArray(listed) ? listed.filter((page): page is ListedPage => typeof page?.id === 'string' && typeof page.label === 'string' && Array.isArray(page.projects)) : null
  } catch {
    return null
  }
}
