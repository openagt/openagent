import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { computerModuleUrl, versionedModuleUrl } from './module-serve.js'
import { readComputerModules } from '../project-modules.js'
import { BUILD_META } from '../build-header.js'

// The page the dashboard serves: the bundle's `index.html`, its import map naming too what this
// computer's modules share with the others (`exports["./parts"]`, such as `@openagt/sessions/parts`). A
// module imports it by that name and bundles none of it, as it does React and `@openagt/ui/module`,
// so the page has one copy, whichever modules use it. Written in as the page is served, and not as it
// is built: the bundle names no package, and the address has the file's version, for a browser to
// keep it for good.

/** The page of the bundle in `dir`; none without one. */
export async function dashboardPage(dir: string): Promise<string | undefined> {
  const page = await readFile(join(dir, 'index.html'), 'utf8').catch(() => undefined)
  return page === undefined ? undefined : withShared(page)
}

/** `page` naming the build it is served as, so it knows its own without asking: OpenAgent may be updated before its first call is answered. */
export function withBuild(page: string, build: string): string {
  return page.replace('<head>', `<head>\n    <meta name="${BUILD_META}" content="${build}">`)
}

const IMPORT_MAP = /(<script type="importmap">)(.*?)(<\/script>)/s

/** `page` with what this computer's modules share in its import map, each fetched with the page: the first module that imports it is not kept waiting for it. */
export async function withShared(page: string): Promise<string> {
  const shared: Record<string, string> = {}
  // With no packages that read, the page opens all the same, and says itself what it cannot show.
  for (const module of await readComputerModules().catch(() => [])) {
    if (module.parts === undefined) continue
    const file = { ...module, entry: module.parts }
    shared[`${module.package}/parts`] = await versionedModuleUrl(computerModuleUrl(file), file)
  }
  const urls = Object.values(shared)
  if (urls.length === 0) return page
  return page.replace(IMPORT_MAP, (_, open: string, map: string, close: string) => {
    const { imports } = JSON.parse(map) as { imports?: Record<string, string> }
    return `${open}${JSON.stringify({ imports: { ...imports, ...shared } }, null, 2)}${close}${urls.map(url => `\n    <link rel="modulepreload" href="${url}">`).join('')}`
  })
}
