import { useModuleHost, usePolled } from '@openagt/ui/module'
import type { UiChatPartProps } from '@openagt/sessions/parts'
import { server } from './calls.js'

/** How often a session's requests are read again at GitHub while its page shows: a merge there changes their marks, and their checks fill theirs. */
const EVERY_MS = 15_000

/**
 * Reads a session's pull requests again at GitHub while its page shows (`chat.part` at `labels`), its copies'
 * too, with their open ones' checks. It draws nothing: the server keeps what it read, and the lists of
 * sessions mark each request by it, from which the page draws its labels, its Changes rows and its title bar.
 */
export function ReadPrs({ projectId, sessionId }: UiChatPartProps) {
  const host = useModuleHost()
  usePolled(() => server(host).sessionPrs(projectId, { sessionId }), [], EVERY_MS, [projectId, sessionId])
  return null
}
