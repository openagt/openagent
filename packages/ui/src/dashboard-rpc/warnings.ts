import { readSecurity, type Security, type WarningsRead } from '@openagt/hooks'
import { distributionHooks } from '../distribution-hooks.js'
import { keptRead } from '../dashboard/kept-reads.js'

// What agents can reach of the person's on this computer (`app.warnings`), as the shell draws it in
// its red bar and the page `/secure` lists it: the modules on say each, the shell none of it.

/** The warnings, and what the computer's security file says: which of them were looked for, and whether this OpenAgent is the one in a VM. */
export interface ComputerWarnings extends WarningsRead, Security {}

/** Every module's warnings; with `again`, each looks now rather than answer what it found before. */
export async function onWarnings(again?: boolean): Promise<ComputerWarnings> {
  const read = async () => (await distributionHooks()).warnings(again === true ? { again } : {})
  return { ...(again === true ? await read() : await keptRead('onWarnings', read)), ...readSecurity() }
}
