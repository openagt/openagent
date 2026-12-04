import { useState, type ReactNode } from 'react'
import { Bot, ChevronRight } from 'lucide-react'
import { cn } from '../lib/utils.js'
import { formatElapsed } from '../lib/format-date.js'
import { runTone, runWord } from '../lib/run-words.js'
import { anyModelName, useAgents } from '../lib/agents.js'
import type { SubagentRow } from '../lib/subagents.js'
import { Markdown } from './Markdown.js'
import { Seconds, StepIcon } from './ToolCalls.js'
import { Facts } from './ui/panel.js'

// A main agent's subagents in its chat, as T3 Code draws them: one row each, with a dot for how it
// stands, what it is on or what it sent under its name, and how long it took. Several started
// together are one row that counts them ("2 subagents", "1 working · 1 done") and opens to a row
// each. A row opens the subagent in the pane beside the chat, its prompt and its transcript.

/** What a subagent sent, on one line: its first line that says something, without its marks. */
function firstLine(text: string): string | undefined {
  const line = text.split('\n').map(part => part.replace(/^[#>*\-\s]+/, '').replace(/[*_`]/g, '').trim()).find(part => part !== '')
  return line
}

/**
 * A subagent as a card, as T3 Code draws one: its name and model; under them what it is on while it
 * works, what it sent once it ended (`report`); at the right how it stands and how long it took.
 * A click opens it in the pane beside the chat.
 */
function AgentRow({ row, report, onOpen }: { row: SubagentRow; report?: string | undefined; onOpen?: ((key: string) => void) | undefined }) {
  const models = useAgents()
  const result = report === undefined ? undefined : firstLine(report)
  return (
    <button type="button" onClick={() => onOpen?.(row.key)} className="group/sub flex w-full min-w-0 items-center gap-1.5 py-0.5 text-left hover:text-foreground" aria-label={`Open the subagent: ${row.name}`}>
      {/* Its mark, with a dot for how it stands: working, ended well, ended otherwise. */}
      <span className="relative flex shrink-0">
        <StepIcon icon={Bot} />
        <span aria-hidden className={cn('absolute -top-0.5 right-0.5 size-1.5 rounded-full', row.working ? 'bg-info' : row.status === 'done' ? 'bg-success' : 'bg-danger')} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="sr-only">{row.working ? 'Running agent' : 'Ran agent'}</span>
          <span className={cn('min-w-0 truncate text-foreground group-hover/sub:underline', row.working && 'text-shimmer')}>{row.name}</span>
          {/* On a phone the name has the line: the model is in the subagent's pane. */}
          {row.model && <span className="shrink-0 text-xs max-sm:hidden">{anyModelName(models, row.model)}</span>}
        </span>
        {row.working
          ? row.calls !== undefined && (
              // What it is on now and how many calls it made.
              <span className="min-w-0 truncate text-xs">
                <Facts facts={[row.tool, `${row.calls} ${row.calls === 1 ? 'call' : 'calls'}`]} />
              </span>
            )
          : result !== undefined && <span className="min-w-0 truncate text-xs">{result}</span>}
      </span>
      <span className="flex shrink-0 items-center gap-2 text-xs tabular-nums" title={`Started ${new Date(row.startedAt).toLocaleString()}`}>
        {row.working ? <span className="text-shimmer">Running</span> : row.status !== 'done' && <span className={runTone(row.status)}>{runWord(row.status)}</span>}
        <Facts facts={[row.working ? <Seconds since={row.startedAt} /> : row.endedAt !== undefined && formatElapsed(Date.parse(row.endedAt) - Date.parse(row.startedAt))]} />
        <ChevronRight aria-hidden className="size-3.5 opacity-60" />
      </span>
    </button>
  )
}

/** How the subagents of one row stand, counted: "1 working · 1 done". */
function standing(rows: readonly SubagentRow[]): string {
  const working = rows.filter(row => row.working).length
  const done = rows.filter(row => !row.working && row.status === 'done').length
  const other = rows.length - working - done
  return [working > 0 && `${working} working`, done > 0 && `${done} done`, other > 0 && `${other} failed`].filter(Boolean).join(' · ')
}

/** The subagents of one stretch of the chat. `lead` is a row the opened list starts with: the session's set-up. `reports`: what each sent when it ended, by its row's key. */
export function SubagentSteps({ rows, lead, reports, onOpen }: { rows: readonly SubagentRow[]; lead?: ReactNode; reports?: ReadonlyMap<string, string> | undefined; onOpen?: ((key: string) => void) | undefined }) {
  const [open, setOpen] = useState(false)
  const only = rows.length === 1 && !lead ? rows[0] : undefined
  if (only) {
    return (
      <div className="min-w-0 flex-1 font-sans text-sm text-muted-foreground">
        <AgentRow row={only} report={reports?.get(only.key)} onOpen={onOpen} />
      </div>
    )
  }
  const working = rows.some(row => row.working)
  const count = rows.length === 1 ? '1 subagent' : `${rows.length} subagents`
  return (
    <div className="min-w-0 flex-1 font-sans text-sm text-muted-foreground">
      <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open} aria-label={count} className="flex w-full min-w-0 items-center gap-1.5 py-0.5 text-left hover:text-foreground">
        <span className="relative flex shrink-0">
          <StepIcon icon={Bot} />
          <span aria-hidden className={cn('absolute -top-0.5 right-0.5 size-1.5 rounded-full', working ? 'bg-info' : rows.every(row => row.status === 'done') ? 'bg-success' : 'bg-danger')} />
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className={cn('truncate text-foreground', working && 'text-shimmer')}>{count}</span>
          <span className="truncate text-xs">{standing(rows)}</span>
        </span>
        <ChevronRight aria-hidden className={cn('size-3.5 shrink-0 opacity-60 transition-transform', open && 'rotate-90')} />
      </button>
      {open && (
        <div className="mt-1 flex flex-col rounded-lg border border-border px-2.5 py-1">
          {lead && <div className="py-0.5 pl-7">{lead}</div>}
          {rows.map(row => (
            <AgentRow key={row.key} row={row} report={reports?.get(row.key)} onOpen={onOpen} />
          ))}
        </div>
      )}
    </div>
  )
}
