import { sameLogin } from '@openagt/team'
import type { AppTeammates } from '@openagt/ui/plugin'
import { accountLogins, accountsRoot, changeTeamPicks, forgetAccount, picksPath, readTeamPicks, stopLogin } from './accounts.js'
import { GIT_HOST_NAME } from './home.js'
import { accountsChanged } from './host-accounts.js'
import { addedBy } from './team.js'

/**
 * The GitHub accounts a team's people added (`ui.teammates`, #3467). Someone removed from the team takes theirs with them:
 * left signed in, a session nobody asked for went on as them, as `@nitedani-agent` did on telefunc/telefunc#636.
 */
export const teammates: AppTeammates = {
  accounts: person => addedBy(person, accountLogins(accountsRoot())).map(({ login, shared }) => ({ service: GIT_HOST_NAME, name: `@${login}`, ...(shared ? { shared } : {}) })),
  removed: person => {
    const [root, picks] = [accountsRoot(), picksPath()]
    // The login started last is theirs: under way still, or not yet an account's folder, it would add one.
    if (sameLogin(readTeamPicks(picks).adding ?? '', person)) {
      stopLogin(root)
      changeTeamPicks(({ adding: _theirs, ...rest }) => rest, picks)
    }
    for (const { login } of addedBy(person, accountLogins(root), picks)) forgetAccount(root, login, picks)
    accountsChanged()
  },
}
