import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

/**
 * The build the dashboard serves (#2452): its page, which names every file of the build by its
 * content (the entry script, the modules of the import map, the sheets). Every answer of the RPC
 * mount carries it in {@link BUILD_HEADER}, and an open page that heard another one first knows it
 * runs old code against a new OpenAgent (`dashboard/lib/build-watch.ts`).
 */

/** The header that carries it; the page reads the same name. */
export const BUILD_HEADER = 'x-openagent-build'

/** The build of the bundle in `dir`: a digest of its page; none without one. */
export async function buildOf(dir: string): Promise<string | undefined> {
  const page = await readFile(join(dir, 'index.html')).catch(() => undefined)
  return page && createHash('sha256').update(page).digest('hex').slice(0, 16)
}
