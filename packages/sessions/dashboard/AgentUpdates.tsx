import { useRef, useState, type RefObject } from 'react'
import { CheckCircle2, Loader2 } from 'lucide-react'
import { Linked, Button, CommandLine, FocusHome, Section, forgetRemembered, useAction, useModuleHost, usePolled, type ModuleHost } from '@openagt/ui/module'
import type { AgentUpdate } from '../src/in-dashboard/server.js'
import { server } from './reads.js'

// In Settings › Updates (#2755), a row for each agent provider on this computer: its version, and that
// it is up to date, or the newer one out with the press that runs the agent's own update. A new
// version can offer other models, so the menu asks for them again after. The Settings gear says each
// newer version, as every update (`ui.attention`'s note), and Settings' Updates row counts it; both
// open here.

/** How often the page asks again: the server itself asks npm twice a day. */
const EVERY_MS = 60 * 60_000

/** How often the page asks again while an update runs, so a tab that did not press it sees it end. */
const UPDATING_EVERY_MS = 5_000

const NONE: AgentUpdate[] = []

/** Whether every agent provider on this computer is known to be at its newest version. */
export async function agentsUpToDate(host: ModuleHost): Promise<boolean> {
  return (await server(host).updates({})).every(agent => agent.latest !== undefined && !agent.behind)
}

export function AgentUpdates() {
  const host = useModuleHost()
  const [running, setRunning] = useState(false)
  const { value: agents, reload } = usePolled(() => server(host).updates({}), NONE, running ? UPDATING_EVERY_MS : EVERY_MS, [])
  const anyUpdating = agents.some(agent => agent.updating === true)
  if (anyUpdating !== running) setRunning(anyUpdating)
  // The agent a press here updated last: its line says so, and takes the keyboard its press had.
  const [updated, setUpdated] = useState<string>()
  const updatedLine = useRef<HTMLParagraphElement>(null)
  if (agents.length === 0) return null
  return (
    <Section title="Agent providers">
      <FocusHome landing={updatedLine}>
        <ul className="divide-y divide-hairline">
          {agents.map(agent => (
            <AgentRow key={agent.agent} agent={agent} {...(agent.agent === updated ? { updatedLine } : {})} reload={reload} onUpdated={() => setUpdated(agent.agent)} />
          ))}
        </ul>
      </FocusHome>
    </Section>
  )
}

/** What is known of an agent's version. */
function versionWords({ installed, latest, behind }: AgentUpdate, updated: boolean): string {
  if (behind) return `${latest} is out. This computer has ${installed}.`
  if (updated) return `Updated to ${installed}`
  return latest === undefined ? `${installed}. Could not check npm for a newer version.` : installed
}

/** One agent: `updatedLine`, set on the one a press here updated last. */
function AgentRow({ agent, updatedLine, reload, onUpdated }: { agent: AgentUpdate; updatedLine?: RefObject<HTMLParagraphElement | null>; reload: () => Promise<void>; onUpdated: () => void }) {
  const host = useModuleHost()
  const { busy: pressed, error, run } = useAction()
  // Pressed here, or running for another tab or computer, as the server's read says.
  const busy = pressed || agent.updating === true
  const press = async (): Promise<void> => {
    // Busy until its new version is read, so the row goes from the press to what it now has.
    await run(async () => {
      const outcome = await server(host).update({ agent: agent.agent })
      if (!outcome.ok) return outcome
      // Its models may be others now: the menu asks for them again.
      forgetRemembered('sessions:agents')
      onUpdated()
      await reload()
      return outcome
    }, 'The update failed without an error message.')
  }
  const updated = updatedLine !== undefined
  return (
    <li className="py-3 text-sm">
      <div className="flex items-center gap-x-3">
        <div className="min-w-0 flex-1">
          <p className="font-medium">{agent.label}</p>
          <p ref={updatedLine} {...(updated ? { role: 'status', tabIndex: -1 } : {})} className="mt-0.5 text-xs text-faint-foreground outline-none">
            {versionWords(agent, updated)}
          </p>
        </div>
        {agent.behind || busy ? (
          // Busy, it keeps the focus it was pressed with: a disabled press would drop it to the page.
          <Button size="sm" variant="outline" className="shrink-0" loading={busy} aria-label={busy ? undefined : `Update ${agent.label}`} onClick={busy ? undefined : () => void press()}>
            {busy && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
            {busy ? 'Updating…' : 'Update'}
          </Button>
        ) : (
          agent.latest !== undefined && (
            <span className="flex shrink-0 items-center gap-1.5 text-muted-foreground">
              <CheckCircle2 className="size-4 text-success" aria-hidden />
              Up to date
            </span>
          )
        )}
      </div>
      {error && (
        <div role="alert" className="mt-1 space-y-0.5 text-xs">
          <p className="text-danger">{`${agent.label} could not be updated. Run this in a terminal to see why, or try again:`}</p>
          <CommandLine command={agent.command} />
          <p className="font-mono text-muted-foreground"><Linked text={error} /></p>
        </div>
      )}
    </li>
  )
}
