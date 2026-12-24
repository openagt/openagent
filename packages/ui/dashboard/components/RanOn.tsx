import { cn } from '@openagt/util-ui-elements'
import { agentOf, modelName, useAgents } from '../lib/agents.js'
import { effortLabel } from '../lib/effort.js'
import type { AgentSaid } from '../lib/agents.js'
import { PackageLogo } from './Logins.js'

/**
 * What ran a session, as the sidebar Log's session card says it at the right of its foot: the
 * model by its maker's logo, with how hard it thought. The logo says the coding agent: its name is
 * not written, only told to a reader that cannot see it. A run whose model its record does not say
 * is the logo alone.
 */
export function RanOn({ ran, model, effort, className }: { ran: AgentSaid; model?: string | undefined; effort?: string | undefined; className?: string | undefined }) {
  const words = [...(model ? [model] : []), ...(model && effort ? [effortLabel(effort)] : [])]
  return (
    <span role="img" aria-label={[ran.label, ...words].join(' · ')} className={cn('flex shrink-0 items-center gap-1.5 text-xs whitespace-nowrap', className)}>
      <PackageLogo svg={ran.logo} className="size-3.5 shrink-0" />
      {words[0] && <span>{words[0]}</span>}
      {words[1] && <span className="text-muted-foreground">· {words[1]}</span>}
    </span>
  )
}

/** {@link RanOn} for a run as a module has it: its coding agent by id, its model by id, its effort. Nothing for an agent the distribution does not have. */
export function AgentRanOn({ driver, model, effort, className }: { driver?: string | undefined; model?: string | undefined; effort?: string | undefined; className?: string | undefined }) {
  const ran = agentOf(useAgents(), driver)
  if (!ran) return null
  return <RanOn ran={ran} model={model !== undefined ? modelName(ran, model) : undefined} effort={effort} className={className} />
}
