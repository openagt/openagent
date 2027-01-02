import { PackageLogo, cn } from '@openagt/ui/module'
import { effortLabel, type AgentOffered } from '@openagt/sessions/parts'

/**
 * What ran a session, as the sidebar Log's session card says it at the right of its foot: the
 * model by its maker's logo, with how hard it thought. The logo says the agent provider: its name is
 * not written, only told to a reader that cannot see it. A session whose model its record does not say
 * is the logo alone.
 */
export function RanOn({ ran, model, effort, className }: { ran: AgentOffered; model?: string | undefined; effort?: string | undefined; className?: string | undefined }) {
  const words = [...(model ? [model] : []), ...(model && effort ? [effortLabel(effort)] : [])]
  return (
    <span role="img" aria-label={[ran.label, ...words].join(' · ')} className={cn('flex shrink-0 items-center gap-1.5 text-xs whitespace-nowrap', className)}>
      <PackageLogo svg={ran.logo} className="size-3.5 shrink-0" />
      {words[0] && <span>{words[0]}</span>}
      {words[1] && <span className="text-muted-foreground">· {words[1]}</span>}
    </span>
  )
}
