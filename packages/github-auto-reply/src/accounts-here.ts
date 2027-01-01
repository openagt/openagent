import type { Settings } from '@openagt/plugins'
import { defaultLogin } from '@openagt/sessions'
import { accountLogins, accountsRoot, calledAs, sessionsAccountDir } from '@openagt/github'

// Which of OpenAgent's GitHub accounts answers on this computer, by its people's own word: the
// account each one's Default profile names, read from this OpenAgent's settings.

/** The account a session works as that `writer` called for, `named` when their call named one ({@link calledAs}). */
export async function calledHere(settings: Settings, writer: string, named?: string): Promise<string | undefined> {
  return calledAs(writer, { ...(named !== undefined ? { named } : {}), picked: async caller => defaultLogin(settings, caller) })
}

/** The account a session that names none works as: the Default profile's while this computer has it, else the account sessions use. */
export async function runsHere(settings: Settings): Promise<string | undefined> {
  const picked = await defaultLogin(settings)
  return picked !== undefined && accountLogins(accountsRoot()).includes(picked) ? picked : sessionsAccountDir()?.login
}
