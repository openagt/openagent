import { stashPendingDraft } from '../lib/draft-handoff.js'
import { useSteadyServices, type HostServices } from '../lib/host-services.js'
import { parseRoute } from '../lib/route.js'
import type { OnStarted } from '../lib/started-from.js'
import { back } from '../lib/use-route.js'
import type { UiSessions } from '../module/session-pages.js'
import type { Address } from './use-address.js'
import type { ShellSettings } from './use-shell-settings.js'

/** What a module is told that asks for a session started or stopped while the module that has them is not there. */
const NO_SESSIONS = { ok: false as const, error: 'The part of OpenAgent that runs sessions did not load. Reload the page to try again.' }

/** The services every module's host is built from, `sessionsModule` the module that has the pages of sessions, once its code is in. */
export function useShellServices({ route, addresses, adjust, go, hrefOf, pageRoute, openProject }: Address, { showSettings }: ShellSettings, sessionStarted: OnStarted, sessionsModule: UiSessions | undefined): HostServices {
  // The shell's services for modules (#1774): what a module page may ask of the
  // dashboard, none of it naming a skill. Bound to each module's package where its host is built.
  return useSteadyServices({
    openSession: (inProject, id) => go({ projectId: inProject, sessionId: id }),
    sessionHref: (inProject, id) => hrefOf({ projectId: inProject, sessionId: id }),
    openPage: (segment, path, inProject, options) => go(pageRoute(segment, path, inProject), options),
    adjustPage: (path, query) => adjust(path ? { ...route, pagePath: path } : route, query),
    pageHref: (segment, path, inProject) => hrefOf(pageRoute(segment, path, inProject)),
    openProject,
    projectHref: inProject => hrefOf({ projectId: null, sessionId: null, scope: inProject }),
    backToPage: (segment, path = [], inProject) =>
      back(
        address => {
          const behind = parseRoute(address, addresses)
          return behind.page === segment && (behind.pagePath ?? []).join('/') === path.join('/')
        },
        () => go(pageRoute(segment, path, inProject)),
      ),
    openSettings: (entry, item) => showSettings(entry, item),
    settingsHref: (entry, item) => hrefOf({ projectId: null, sessionId: null, settings: entry, ...(item ? { settingsItem: item } : {}) }),
    startSession: async (inProject, prompt, opts) => {
      if (!sessionsModule) return NO_SESSIONS
      // Several started in a row (Start all) would edit one folder at once: each gets a branch of its own.
      const result = await sessionsModule.start(inProject, { prompt, ...(opts?.title !== undefined ? { title: opts.title } : {}), ...(opts?.land === false ? { ownBranch: true } : {}) })
      if (!result.ok) return result
      // A module starting several sessions in a row asks not to land (#1818): the rail learns of the session as of any other.
      if (opts?.land ?? true) sessionStarted(inProject, prompt, result.sessionId)
      return result
    },
    stopSession: async (inProject, id) => (sessionsModule ? sessionsModule.stop(inProject, id) : NO_SESSIONS),
    openPane: (inProject, id, pane) => sessionsModule?.openPane(inProject, id, pane),
    // The launcher rehydrates a stashed draft once as it mounts (#1066): the same carry every
    // "Configure first, then run" uses.
    configureSession: (inProject, prompt) => {
      stashPendingDraft(prompt)
      go({ projectId: inProject, sessionId: null })
    },
  })
}
