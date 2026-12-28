import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { AgentSaved } from '@openagt/agent-driver'

/**
 * What Claude Code's settings name: the model (`model`), and the effort, a model's own
 * (`modelSettings`) before the one for every model (`effortLevel`). Read off the checkout's local
 * settings, its project settings, then the person's own (`user`), which `skills` off leaves out
 * (`--setting-sources project,local`): the first file that says one is the one.
 */
export async function claudeSaved(opts: { cwd?: string | undefined; home: string; user: boolean }): Promise<AgentSaved> {
  const files = [
    ...(opts.cwd !== undefined ? [join(opts.cwd, '.claude', 'settings.local.json'), join(opts.cwd, '.claude', 'settings.json')] : []),
    ...(opts.user ? [join(opts.home, '.claude', 'settings.json')] : []),
  ]
  const settings = await Promise.all(files.map(file => readFile(file, 'utf8').then(text => record(JSON.parse(text))).catch(() => undefined)))
  const first = (said: (file: Record<string, unknown>) => unknown): string | undefined => settings.flatMap(file => (file ? [said(file)] : [])).find((value): value is string => typeof value === 'string' && value !== '')
  const model = first(file => file['model'])
  return {
    // `default` is no pick: Claude Code's own recommendation.
    ...(model !== undefined && model !== 'default' ? { model } : {}),
    effort: id => first(file => record(record(file['modelSettings'])?.[id])?.['effortLevel'] ?? file['effortLevel']),
  }
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined
}
