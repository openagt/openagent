// account-rotation's UI part: the package's `./dashboard` export. Its presses on sessions' coding agent accounts
// card, in the places the card leaves for them (`@openagt/sessions/parts`): "Add" at its title, the press of an agent
// with no account (which Connect a coding agent shows too), and an account's name and presses in its open row. Each
// changes the accounts through the plugin's own server part (`../src/server.ts`), in no project.
import { defineUiModule } from '@openagt/ui/module'
import { AccountPresses, RenameAccount } from './AccountPresses.js'
import { AddAccounts } from './AddAccounts.js'
import { ConnectAgent } from './adding.js'

export default defineUiModule({
  name: 'account-rotation',
  hooks: {
    'ui.view': [
      { place: 'accounts.add', id: 'add', View: AddAccounts },
      { place: 'accounts.connect', id: 'connect', View: ConnectAgent },
      { place: 'accounts.account', id: 'name', at: 'name', View: RenameAccount },
      { place: 'accounts.account', id: 'presses', at: 'press', View: AccountPresses },
    ],
  },
})
