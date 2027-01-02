import { randomBytes } from 'node:crypto'
import { chmod, mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { probeCli, type AgentAccount, type AgentLogins } from '@openagt/agent-driver'
import { accountEnv, accountFile, accountFolder, accountsDir, forgetLogins, loginsIn } from './account-files.js'
import { hasModel, listProviders, signInAt, signOutAt } from './providers.js'
import { onServer, type OnServer } from './server.js'

/**
 * OpenCode's accounts on this computer (`AgentProvider.accounts`, the list `opencode`): the person's own,
 * and the ones added beside it. An account is a person, with every login they have in OpenCode; it
 * has the models of those, and the free ones, which need no login: the person's own can always take a
 * session. OpenCode says nothing of how much is left of an account.
 */
export function opencodeLogins(server: OnServer = onServer): AgentLogins {
  return {
    list: 'opencode',
    service: 'OpenCode',
    envLogins: [],
    installed: async () => (await probeCli('opencode', ['--version'])).ok,
    ownLoginThere: () => true,
    whoIs: async (account, env) => {
      const logins = loginsIn(accountFile(account, env))
      return logins.length > 0 ? { logins } : {}
    },
    signOut: async env => void forgetLogins(accountFile(OWN, env)),
    signIn: async () => ({ ok: false, error: 'Say which model provider to sign in to.' }),
    isSignInCode: code => /^\S{6,}$/.test(code),
    async forget(account, env) {
      if (account.login === undefined) return
      // Sessions that were on it go on with their conversation on another: it is kept where there is one, its logins never.
      if (!forgetLogins(accountFile(account, env))) await rm(accountFolder(account, env), { recursive: true, force: true })
    },
    usage: async () => undefined,
    providers: {
      list: env => server(env, listProviders),
      signedInAt: (account, env) => loginsIn(accountFile(account, env)).map(({ provider }) => provider),
      async signIn(account, provider, key, said, env) {
        const on = account ?? { name: 'new', login: `opencode-${randomBytes(6).toString('hex')}` }
        if (on.login !== undefined) {
          await mkdir(accountsDir(env), { recursive: true, mode: 0o700 })
          await mkdir(accountFolder(on, env), { recursive: true, mode: 0o700 })
          await chmod(accountFolder(on, env), 0o700)
        }
        const failed = await server(accountEnv(on, env), ask => signInAt(ask, provider, key, said)).catch((err: unknown) => (err instanceof Error ? err.message : String(err)))
        if (failed === undefined) return { ok: true, login: on.login ?? '' }
        if (account === undefined) await rm(join(accountsDir(env), on.login!), { recursive: true, force: true })
        return { ok: false, error: failed }
      },
      signOut: (account, provider, env) => server(accountEnv(account, env), ask => signOutAt(ask, provider)),
      of: model => model.slice(0, model.indexOf('/')),
      hasModel: (account, model, env) => server(accountEnv(account, env), ask => hasModel(ask, model)),
    },
  }
}

const OWN: AgentAccount = { name: '' }
