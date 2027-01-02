import type { AgentAccount } from '@openagt/agent-driver'
import { accountEnv, accountFile, folderOf, newestFile, subagentsIn } from './account-files.js'
import { onServer, type OnServer } from './server.js'

/**
 * Have an account's file hold a conversation as it went on last, with its subagents', so a session
 * that changes accounts goes on with the same one. An older copy there, from when the session was on
 * this account before, is taken out first: OpenCode takes in no conversation it has.
 */
export async function bringConversation(conversation: string, account: AgentAccount, env: NodeJS.ProcessEnv, server: OnServer = onServer): Promise<void> {
  const to = accountFile(account, env)
  const from = newestFile(conversation, env)
  if (from === undefined || from === to) return
  const ids = [conversation, ...subagentsIn(from, conversation)]
  const copies = await server({ ...env, OPENCODE_DB: from }, ask =>
    Promise.all(
      ids.map(async id => {
        const directory = folderOf(from, id)
        // Unsaid, it would work in the server's folder from then on.
        return { ...((await ask('GET', `/api/experimental/session/${id}/export`)) as object), ...(directory !== undefined ? { location: { directory } } : {}) }
      }),
    ),
  )
  await server(accountEnv(account, env), async ask => {
    // Its subagents' go with it.
    if (folderOf(to, conversation) !== undefined) await ask('DELETE', `/api/session/${conversation}`)
    // One after the other: a subagent's is taken in under the one it is of.
    for (const copy of copies) await ask('POST', '/api/experimental/session/import', copy)
  })
}
