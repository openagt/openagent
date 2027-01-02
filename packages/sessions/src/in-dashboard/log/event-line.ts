import { pickedIds } from '../../browser.js'
import type { ChoiceOption, SessionEvent } from '../../log/session-event.js'
import { actWords } from './by-words.js'
import type { DriverEvent, DriverRateLimit } from '@openagt/agent-driver'

// A session's event as one line of text, for the rows of its log that have no drawing of their own.
// Node-free: the page shows it.

/** Render a {@link SessionEvent} as one line a person reads. */
export function formatSessionEvent(event: SessionEvent): string {
  switch (event.kind) {
    case 'session':
      return `◆ ${event.fake ? 'fake' : event.driver}${event.model ? ` (${event.model})` : ''} in ${event.workspace}${
        event.agentProviderSessionLink ? ` — ${event.agentProviderSessionLink}` : ''
      }`
    case 'agent-provider-session':
      return `  agent provider session ${event.agentProviderSessionId}${event.agentProviderSessionLink ? ` — ${event.agentProviderSessionLink}` : ''}`
    case 'screen':
      return `◆ ${event.label}`
    case 'log':
      return `  ${event.message}`
    case 'act':
      return `◆ ${actWords(event.act, event.by)}`
    case 'error':
      return `✗ ${event.headline}${event.detail ? `\n    ${event.detail.replace(/\n/g, '\n    ')}` : ''}`
    case 'settled':
      return `◆ done for now — waiting for your next message`
    case 'branch':
      return `  branch: ${event.branch}`
    case 'pull-request':
      return `  pull request: #${event.number}`
    case 'usage':
      return `  spend: $${event.costUsd.toFixed(4)}`
    case 'choice': {
      const mark = (o: ChoiceOption) =>
        event.multi ? (o.default ? '[x]' : '[ ]') : o.id === event.recommended ? '●' : '○'
      const opts = event.options.map(o => `    ${mark(o)} ${o.label}`).join('\n')
      return `? ${event.title}\n${opts}`
    }
    case 'choice-resolved':
      return `  ✓ chose ${pickedIds(event.picked).join(', ') || '(none)'} (${event.by})`
    case 'driver':
      return formatDriverEvent(event.event)
    case 'intent':
      return `▶ "${truncate(event.text)}"`
    case 'title':
      return `Named the session: ${truncate(event.text)}`
    case 'end':
      if (event.ok) return '✓ finished'
      if (event.stopped) return '■ stopped'
      if (event.paused) return '‖ paused while OpenAgent restarts'
      if (event.waiting) return '? waiting for an answer'
      return `✗ failed: ${event.detail ?? 'unknown error'}`
  }
}

function formatDriverEvent(event: DriverEvent): string {
  switch (event.type) {
    case 'start':
      return `  › prompt: ${truncate(event.prompt, 140)}`
    case 'steered':
      return `  › message: ${truncate(event.text, 140)}`
    case 'loaded':
      return `  loaded: ${event.given.map(({ label, items }) => `${label} ${items.length}`).join(', ')}`
    case 'queued':
      return `  › queued: ${truncate(event.text, 140)}`
    case 'unqueued':
      return `  › no longer queued`
    // Normally consumed by telemetry before it reaches a stream (#1322); rendered anyway so a
    // stray one reads as what it is rather than crashing the formatter.
    case 'agent-provider-session':
      return `  agent provider session ${event.agentProviderSessionId}`
    case 'model':
      return `  model ${event.model}`
    case 'account':
      return `  account ${event.account}`
    case 'tokens':
      return `  ${event.tokens} tokens written so far`
    case 'context':
      return `  ${event.tokens} tokens of context`
    case 'thinking':
      return `  thinking`
    // A message or a thought being written reads as the text it has so far; a diary never holds one.
    case 'partial':
      return event.thought ? `    💭 ${truncate(event.text, 140)}` : `    ${truncate(event.text)}`
    case 'text':
      return `    ${truncate(event.text)}`
    case 'action':
      return event.detail !== undefined ? `    · ${event.label}  ${truncate(event.detail, 140)}` : `    · ${event.label}`
    case 'output':
      return `      ${event.failed ? '✗' : '→'} ${truncate(event.text, 140)}`
    case 'subagent':
      return `    ${event.status === 'ended' ? '✓' : event.status === 'failed' ? '✗' : '·'} subagent ${truncate(event.name ?? event.role ?? event.id, 60)}`
    case 'thought':
      return `    💭 ${truncate(event.text, 140)}`
    case 'background':
      return event.tasks.length > 0 ? `  … waiting on ${event.tasks.map(task => truncate(task.command ?? task.description ?? task.id, 80)).join(', ')}` : `  … awake`
    case 'result':
      return `  ‹ turn complete`
    case 'rate-limit':
      return `    ${formatRateLimit(event.limit)}`
    case 'error':
      return `  ! agent error: ${event.message}`
    case 'notice':
      return `  ~ ${event.message}`
    case 'question':
      return `  ? ${truncate(event.question.title, 140)}`
  }
}

/** Quiet on the happy path: only worth a line when the usage limit is near or reached. */
function formatRateLimit(limit: DriverRateLimit): string {
  const resets = new Date(limit.resetsAt).toISOString()
  if (limit.status === 'rejected') return `✗ usage limit reached (${limit.window}), resets ${resets}`
  if (limit.status === 'allowed_warning') return `! usage limit almost reached (${limit.window}), resets ${resets}`
  return `· usage limit ${limit.status} (${limit.window}), resets ${resets}`
}

function truncate(text: string, max = 100): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > max ? flat.slice(0, max - 1) + '…' : flat
}
