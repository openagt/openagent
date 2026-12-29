// What a package's `./browser` entry leads to that a browser does not have (#3194): one node module there drags
// Node-only code into a page's bundle, and the bundler says so only as a warning, in another package's build.
import { readFile } from 'node:fs/promises'

/**
 * The imports the built file at `url` leads to, through its own package's files, that are neither one of
 * those nor another package's `./browser` entry: none for an entry browser-side code can import.
 */
export async function importsNoBrowserHas(url, seen = new Set()) {
  if (seen.has(url.href)) return []
  seen.add(url.href)
  const source = await readFile(url, 'utf8')
  const found = []
  for (const [, specifier] of source.matchAll(/^\s*(?:import|export)\b(?:[^'"]*?\bfrom)?\s*['"]([^'"]+)['"]/gm)) {
    if (specifier.startsWith('.')) found.push(...(await importsNoBrowserHas(new URL(specifier, url), seen)))
    else if (!/^@openagt\/[^/]+\/browser$/.test(specifier)) found.push(specifier)
  }
  return found
}
