import type { LocalSessions } from '@openagt/sessions'

/**
 * This computer's sessions, as far as the dashboard uses them: it lists them, a module's press acts on one
 * (`RpcHost`), and its live screen is shown. The dashboard runs no agent and reads no session's files nor
 * its log; what the pages of sessions read of one, and do to it, is `@openagt/sessions-ui`'s own (its
 * server part).
 */
export type Sessions = Pick<LocalSessions, 'steer' | 'note' | 'record' | 'list' | 'questions' | 'screen'>
