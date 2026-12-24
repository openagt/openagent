import { ACCOUNTS_SETTINGS } from '@openagt/hooks/ui'
import { Skeleton } from '@openagt/util-ui-elements'
import { SentenceShape, Slot } from './ui/slot.js'
import { useMountedModules, useSettingsParts } from '../lib/use-modules.js'
import { useProjects } from '../lib/shell-projects.js'
import { ModuleSlot, projectsHaving } from './ModulePageView.js'
import { useProjectLabel } from '../lib/project-labels.js'

// The Accounts page: every account OpenAgent's agents work with, in one place. An agent can
// reach what its accounts can, and nothing else is a permission. Every part of the page is a
// module's (`settings.section` in `accounts`): the coding agents' accounts, where an agent with no account has
// a row that adds one, and the git hosts'.

/** Settings › Accounts (his ask, 11-28: Profiles and Permissions belong in Settings; named Accounts since #2528). */
export function AccountsSettings() {
  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">The accounts your agents work with: what an agent can reach is what these accounts can.</p>
      <AccountsList />
    </div>
  )
}

/** Every account, as the page lists them. */
export function AccountsList() {
  return (
    <div className="space-y-8">
      <ModuleSections />
    </div>
  )
}

/**
 * The modules' parts of the page (`settings.section` in `accounts`), in their order. While the modules load,
 * they wait in the room of one part's emptiest answer: its heading and one sentence.
 */
function ModuleSections() {
  const modules = useMountedModules()
  const projects = useProjects()
  const label = useProjectLabel()
  const sections = useSettingsParts(modules, ACCOUNTS_SETTINGS)
  return (
    <Slot of={{ value: sections, state: sections.length > 0 || modules.loaded ? 'fresh' : 'unknown' }} shape={<CardShape />}>
      {sections =>
        sections.length > 0 && (
          <div className="space-y-8">
            {sections.map(section => (
              <ModuleSlot key={`${section.package} ${section.id}`} package={section.package} label={section.title}>
                <section.View projects={projectsHaving(section.projects, projects, label)} />
              </ModuleSlot>
            ))}
          </div>
        )
      }
    </Slot>
  )
}

/** A part's heading and its one sentence, while they are read. */
function CardShape() {
  return (
    <>
      {/* As high as a part's heading row (`PanelGroup`): the card that lands moves nothing under it. */}
      <div className="mb-2 flex h-5 items-center">
        <Skeleton className="h-4 w-48" />
      </div>
      <SentenceShape />
      {/* The emptiest answer's sentence takes a second line on a phone. */}
      <div className="md:hidden">
        <SentenceShape />
      </div>
    </>
  )
}
