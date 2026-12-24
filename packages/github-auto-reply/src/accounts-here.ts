import { handedDownSettings } from '@openagt/agent-driver'
import { accountLogins, accountsRoot, calledAs, defaultLogin, runsAccountDir } from '@openagt/github'

// Which of OpenAgent's GitHub accounts answers on this computer, by its people's own word: the
// account each one's Default profile names, read from the settings of the OpenAgent that started
// this process.

/** The account a run works as that `writer` called for, `named` when their call named one ({@link calledAs}). */
export async function calledHere(writer: string, named?: string): Promise<string | undefined> {
  return calledAs(writer, { ...(named !== undefined ? { named } : {}), picked: async caller => defaultLogin(await handedDownSettings(), caller) })
}

/** The account a run that names none works as: the Default profile's while this computer has it, else the account runs use. */
export async function runsHere(): Promise<string | undefined> {
  const picked = await defaultLogin(await handedDownSettings())
  return picked !== undefined && accountLogins(accountsRoot()).includes(picked) ? picked : runsAccountDir()?.login
}
