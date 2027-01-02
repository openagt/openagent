import type { PackagePlugins } from '@openagt/plugins'
import type { AppTeammates } from '@openagt/ui/plugin'
import { addedBy, readAccounts } from './accounts.js'
import { cancelAddingOf } from './adding.js'
import { removeAdded } from './login.js'
import { loginWiring, type LoginWiring } from './wiring.js'

/** The agent providers' accounts a team's people added (`ui.teammates`, #3467): someone removed from the team takes theirs with them, the ones they shared too. */
export function teammates(wiringOf: (plugins: PackagePlugins) => LoginWiring = loginWiring): AppTeammates {
  return {
    accounts: async (person, { plugins }) => {
      const wiring = wiringOf(plugins)
      return (await wiring.logins()).flatMap(({ list, service }) => addedBy(person, readAccounts(wiring.path(list))).map(({ name, shared }) => ({ service, name, ...(shared ? { shared } : {}) })))
    },
    removed: async (person, { plugins }) => {
      const wiring = wiringOf(plugins)
      const failed: string[] = []
      for (const logins of await wiring.logins()) {
        cancelAddingOf(person, logins.list, wiring)
        for (const { name } of addedBy(person, readAccounts(wiring.path(logins.list)))) {
          await removeAdded(logins, name, wiring).catch((err: unknown) => void failed.push(`the login of the ${logins.service} account ${name}: ${err instanceof Error ? err.message : String(err)}`))
        }
      }
      if (failed.length > 0) throw new Error(failed.join(' '))
    },
  }
}
