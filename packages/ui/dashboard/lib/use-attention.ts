import type { SessionPlugins } from '@openagt/plugins'
import type { Attention } from '../../src/index.js'
import { onAttention } from '../rpc/attention.js'
import { usePolled } from './use-async.js'
import { pluginsAgain } from './plugins-switched.js'

/** How often what needs the person is asked again, besides when a plugin is switched. */
const ATTENTION_MS = 15_000

/**
 * What the modules on say needs the person (`ui.attention`): about this computer, and with a
 * project, about it and the session options picked there. `null` until first read; kept in this
 * browser per project, across reloads too, so a page opened again says it from its first frame. Asked again at once
 * when `again` changes: a fix just ran.
 */
export function useAttention(projectId: string | null, options?: SessionPlugins, again: unknown = 0): Attention[] | null {
  const key = `${projectId ?? ''}\n${JSON.stringify(options ?? null)}`
  const read = usePolled<Attention[] | null>(
    async () => (await onAttention(projectId, options)).items,
    null,
    ATTENTION_MS,
    [key, again],
    // Each read under its own name, its options with it; the project's own, with none, kept across reloads too.
    { remember: `attention:${key}`, ...(options === undefined ? { stored: true as const } : {}) },
    pluginsAgain,
  )
  return read.value
}
