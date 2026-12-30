import { ChatShape } from '../components/ChatPane.js'
import { ComposerShape } from '../components/ComposerFrame.js'
import { DashboardPage } from '../components/DashboardPage.js'
import { LauncherShape } from '../components/LauncherFrame.js'
import { ModulePageView, ModuleSlot } from '../components/ModulePageView.js'
import { NotFound, PluginOffPage } from '../components/NotFound.js'
import { PageShape } from '../components/Page.js'
import { SettingsMain } from '../components/SettingsPage.js'
import type { ReadState } from '../lib/use-async.js'
import type { OnStarted } from '../lib/started-from.js'
import { PLUGINS_SETTINGS } from '../module/places.js'
import { SESSIONS_ID } from '../../src/project-address.js'
import type { Address } from './use-address.js'
import type { ShellProjects } from './use-shell-projects.js'
import type { ShellSettings } from './use-shell-settings.js'

/** A session's page or the launcher while the projects are read, as its shape; nothing for another address. */
function WaitingShape({ of }: { of: Address['waitingFor'] }) {
  return of === 'launcher' ? <LauncherShape /> : of === 'session' ? <ChatShape /> : null
}

// Route the main pane: the Overview dashboard when no project is selected (#471), Settings, a
// module's page, or a line saying there is no such page. The pages of sessions are a module's (`ui.sessions`).
export function MainPane({ address, shell, settings, waitingState, agentStarted }: { address: Address; shell: ShellProjects; settings: ShellSettings; waitingState: ReadState; agentStarted: OnStarted }) {
  const { route, addressesRead, projectId, agentId, pageSegment, scope, scopePending, addressed, unknownProject, projectPending, scopedProjects, modulePages, modulePage, pluginsRead, pluginOff, listedPage, projectWord, waitingFor, hrefOf, selectScope, showDashboard } = address
  const { projects, labels, modules } = shell
  const { sessions, loaded: modulesLoaded } = modules
  const { settingsShown, settingsProps, showSettings } = settings
  if (settingsShown) return <SettingsMain {...settingsProps} />
  if (pageSegment) {
    if (modulePage)
      return <ModulePageView page={modulePage} projects={scopedProjects} projectId={scope} path={route.pagePath ?? []} />
    // Not read yet is not "no such page": the modules are imported after the first read, and
    // until the projects are read too a project's name reads as a page's word.
    if (!addressesRead) return projectWord ? <WaitingShape of={waitingFor} /> : <PageShape title={listedPage?.label} />
    // Whether a plugin that is off has the page is not read yet: nothing is said to be missing.
    if (pluginsRead.state === 'unknown' && !pluginsRead.failing) return <PageShape title={undefined} />
    if (pluginOff) {
      const item = pluginOff.projectId
      return (
        <PluginOffPage
          label={pluginOff.label}
          inProject={item !== undefined ? (labels.get(item) ?? item) : undefined}
          href={hrefOf({ projectId: null, agentId: null, settings: PLUGINS_SETTINGS, ...(item !== undefined ? { settingsItem: item } : {}) })}
          onOpen={() => showSettings(PLUGINS_SETTINGS, item)}
        />
      )
    }
    // A page another project's package adds is not the picked project's.
    const inAnother = scope !== null && modulePages.some(page => page.id === pageSegment)
    return (
      <NotFound
        title="No such page"
        detail={
          inAnother
            ? `The project "${projects.find(p => p.id === scope)?.name ?? scope}" has no package that adds a page at "${pageSegment}".`
            : route.scope === undefined
              ? `No project has the address "/${pageSegment}", and no installed package adds a page there.`
              : `No installed package adds a page at "${pageSegment}".`
        }
        actionLabel="Go to the Overview"
        href={hrefOf({ projectId: null, agentId: null })}
        onAction={showDashboard}
      />
    )
  }
  if (unknownProject)
    return (
      <NotFound
        title="No such project"
        detail={`No project is registered as "${addressed}". It may have been removed, or the link may be from another computer.`}
        actionLabel="Go to the Overview"
        href={hrefOf({ projectId: null, agentId: null })}
        onAction={showDashboard}
      />
    )
  if (!projectId) {
    // A project's Overview whose project is not read yet: not every project's.
    if (scopePending) return null
    return (
      <DashboardPage
        waitingState={waitingState}
        cardsRead={addressesRead}
        projects={projects}
        scope={scope}
        start={
          sessions ? (
            <ModuleSlot package={sessions.package} label="Prompt box">
              <sessions.OverviewStart
                projectId={scope ?? SESSIONS_ID}
                projectName={scope !== null ? (labels.get(scope) ?? null) : null}
                onStarted={agentStarted}
                onPickProject={id => selectScope(id === SESSIONS_ID ? null : id)}
              />
            </ModuleSlot>
          ) : modulesLoaded ? null : (
            <ComposerShape />
          )
        }
      />
    )
  }
  // Which project the address names is not known yet, or the code of the pages of sessions is not in: the page's shape, launcher or session.
  if (projectPending || !modulesLoaded) return agentId === null ? <LauncherShape /> : <ChatShape />
  return (
    <NotFound
      title="Sessions can’t be shown"
      detail="The part of OpenAgent that shows sessions did not load. Reload the page to try again."
      actionLabel="Go to the Overview"
      href={hrefOf({ projectId: null, agentId: null })}
      onAction={showDashboard}
    />
  )
}
