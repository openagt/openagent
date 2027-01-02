import { existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { AgentAccount, ProviderLogin } from '@openagt/agent-driver'

// Where OpenCode's accounts are. OpenCode keeps its logins and its conversations in one SQLite file,
// and `OPENCODE_DB` names another: an added account is a file of its own, which OpenCode makes, and
// renews the logins in. Nothing else of the person's moves with it: their settings, and the folders of
// the programs a session runs, stay where they are. The person's own file is OpenCode's usual one.
//
// What is asked before each turn, or of every row of a list, is read from the files here: OpenCode
// takes a moment to start. What changes them is OpenCode's own (`server.ts`).

const stateDir = (env: NodeJS.ProcessEnv): string => join(env['XDG_STATE_HOME'] || join(env['HOME'] || homedir(), '.local', 'state'), 'agent-driver')

/** The folder the added accounts are in, a folder each. */
export const accountsDir = (env: NodeJS.ProcessEnv): string => join(stateDir(env), 'opencode-accounts')

/** An added account's folder, which the list names by {@link AgentAccount.login}. */
export function accountFolder({ name, login }: AgentAccount, env: NodeJS.ProcessEnv): string {
  if (login === undefined || !/^[\w-]+$/.test(login)) throw new Error(`${name} is not an added OpenCode account`)
  return join(accountsDir(env), login)
}

const fileIn = (folder: string): string => join(folder, 'opencode.db')

/** The file the person's own logins are in. */
const ownFile = (env: NodeJS.ProcessEnv): string => env['OPENCODE_DB'] || join(env['XDG_DATA_HOME'] || join(env['HOME'] || homedir(), '.local', 'share'), 'opencode', 'opencode.db')

/** The file an account is in. */
export const accountFile = (account: AgentAccount, env: NodeJS.ProcessEnv): string => (account.login === undefined ? ownFile(env) : fileIn(accountFolder(account, env)))

/** The environment OpenCode runs in on an account. */
export const accountEnv = (account: AgentAccount, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv => (account.login === undefined ? env : { ...env, OPENCODE_DB: accountFile(account, env) })

/** The part of Node's SQLite taken here: the types of an older Node know none of it. */
interface Sqlite {
  DatabaseSync: new (path: string, options?: { readOnly?: boolean; timeout?: number }) => { prepare(sql: string): { all(...values: string[]): unknown[] }; exec(sql: string): void; close(): void }
}

const BUSY_MS = 5_000

function opened<T>(file: string, readOnly: boolean, use: (database: InstanceType<Sqlite['DatabaseSync']>) => T): T {
  const { DatabaseSync } = (process as unknown as { getBuiltinModule(name: string): Sqlite }).getBuiltinModule('node:sqlite')
  const database = new DatabaseSync(file, { readOnly, timeout: BUSY_MS })
  try {
    return use(database)
  } finally {
    database.close()
  }
}

/** The rows `sql` finds in an account's file: none where there is no file, or OpenCode has not made its tables. */
function rows(file: string, sql: string, ...values: string[]): Record<string, unknown>[] {
  if (!existsSync(file)) return []
  try {
    return opened(file, true, database => database.prepare(sql).all(...values)) as Record<string, unknown>[]
  } catch {
    return []
  }
}

/** What a token says of whose it is: the claims of a JWT. Nothing of any other. */
function claims(token: unknown): Record<string, unknown> {
  try {
    return JSON.parse(Buffer.from(String(token).split('.')[1]!, 'base64url').toString('utf8')) as Record<string, unknown>
  } catch {
    return {}
  }
}

const said = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined)
const part = (value: unknown, key: string): unknown => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[key] : undefined)

/** The logins in an account's file, the first signed in to first, and whose each is as far as OpenCode keeps that: of a ChatGPT login, its email and its plan. Never the login itself. */
export function loginsIn(file: string): ProviderLogin[] {
  // Of two at one provider, OpenCode runs on the active one.
  return rows(file, 'SELECT integration_id, label, value, max(coalesce(active, 0)) FROM credential WHERE integration_id IS NOT NULL GROUP BY integration_id ORDER BY time_created').flatMap(({ integration_id, label, value }) => {
    const provider = String(integration_id)
    try {
      const login = JSON.parse(String(value)) as Record<string, unknown>
      const who = claims(login['access'])
      const email = said(part(login['metadata'], 'email')) ?? said(who['email']) ?? said(part(who['https://api.openai.com/profile'], 'email'))
      const plan = said(part(who['https://api.openai.com/auth'], 'chatgpt_plan_type'))
      const key = login['type'] === 'key'
      return [{ provider, name: providerName(provider, String(label), key), ...(email !== undefined ? { email } : {}), ...(plan !== undefined ? { plan } : {}), ...(key ? { key: true as const } : {}) }]
    } catch {
      return []
    }
  })
}

/** What a login at a provider is called. OpenAI's with a plan is at ChatGPT, as a person knows it. `label`: what OpenCode calls it, the provider's name for one this package made. */
export function providerName(id: string, label: string, key: boolean): string {
  return id === 'openai' && !key ? 'ChatGPT' : id === 'github-copilot' ? 'GitHub Copilot' : label
}

/** When an account's file last heard of a conversation. */
function lastIn(file: string, conversation: string): number | undefined {
  const at = rows(file, 'SELECT time_updated FROM session_v2 WHERE id = ?', conversation)[0]?.['time_updated']
  return typeof at === 'number' ? at : undefined
}

/** The file that has a conversation as it went on last, among every account's: each one it was on keeps its copy, and one taken off the list keeps its conversations. None where none has it. */
export function newestFile(conversation: string, env: NodeJS.ProcessEnv): string | undefined {
  let added: string[] = []
  try {
    added = readdirSync(accountsDir(env)).map(name => fileIn(join(accountsDir(env), name)))
  } catch {
    // No account was ever added.
  }
  const own = ownFile(env)
  if (added.length === 0) return own
  let newest: { file: string; at: number } | undefined
  for (const file of [own, ...added]) {
    const at = lastIn(file, conversation)
    if (at !== undefined && at > (newest?.at ?? -1)) newest = { file, at }
  }
  return newest?.file
}

/** The folder a conversation works in, by an account's file: none where the file does not have it. */
export const folderOf = (file: string, conversation: string): string | undefined => said(rows(file, 'SELECT directory FROM session_v2 WHERE id = ?', conversation)[0]?.['directory'])

/** The subagents a conversation has in an account's file, and theirs, each after the one it is of. */
export function subagentsIn(file: string, conversation: string): string[] {
  return rows(file, 'SELECT id FROM session_v2 WHERE parent_id = ?', conversation).flatMap(({ id }) => [String(id), ...subagentsIn(file, String(id))])
}

/** Take every login out of an account's file, with no trace of one left in it; whether conversations stay in it. */
export function forgetLogins(file: string): boolean {
  if (!existsSync(file)) return false
  return opened(file, false, database => {
    database.exec('PRAGMA secure_delete = ON; DELETE FROM credential; VACUUM; PRAGMA wal_checkpoint(TRUNCATE)')
    return database.prepare('SELECT id FROM session_v2 LIMIT 1').all().length > 0
  })
}
