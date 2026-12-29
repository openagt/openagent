import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DISTRIBUTION_ENV } from '@openagt/plugins'

/**
 * OpenAgent's version, as a report says it: that of the package it is installed as, the nearest
 * `package.json` with a name above the distribution this process was handed. `unknown` with none.
 */
export function openagentVersion(env: NodeJS.ProcessEnv = process.env): string {
  const file = env[DISTRIBUTION_ENV]
  if (!file) return 'unknown'
  for (let dir = dirname(file); ; dir = dirname(dir)) {
    try {
      const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { name?: unknown; version?: unknown }
      if (typeof pkg.name === 'string' && pkg.name) return typeof pkg.version === 'string' ? pkg.version : 'unknown'
    } catch {
      // No package here: the folder above.
    }
    if (dirname(dir) === dir) return 'unknown'
  }
}
