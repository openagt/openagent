import { quoted } from './address.js'
import { installed } from './run.js'

// The package managers of Linux, for what OpenAgent needs of a computer's own programs: the
// install's tools, and what runs its VM (`@openagt/security`).

/** The package managers the install knows: how each installs packages, and how a person removes them again. */
export const PACKAGE_MANAGERS = {
  'apt-get': { install: 'DEBIAN_FRONTEND=noninteractive apt-get install -y', remove: 'apt-get remove' },
  dnf: { install: 'dnf install -y', remove: 'dnf remove' },
  pacman: { install: 'pacman -S --needed --noconfirm', remove: 'pacman -R' },
  zypper: { install: 'zypper --non-interactive install', remove: 'zypper remove' },
}
export type PackageManager = keyof typeof PACKAGE_MANAGERS

/** The shell line that installs `packages` with `manager`. An `apt-get` that knows no package yet reads the list of packages first. */
export function installPackagesLine(manager: PackageManager, packages: string[]): string {
  const line = `${PACKAGE_MANAGERS[manager].install} ${packages.map(quoted).join(' ')}`
  return manager === 'apt-get' ? `${line} || { apt-get update && ${line}; }` : line
}

/** The script that installs `packages` with `manager`, and says what the package manager said only when it fails. */
export function installPackagesScript(manager: PackageManager, packages: string[]): string {
  return `said=$(mktemp)
if ! { ${installPackagesLine(manager, packages)}; } >"$said" 2>&1; then cat "$said" >&2; rm -f "$said"; exit 1; fi
rm -f "$said"
`
}

/** The package manager of this computer; none it knows. */
export async function packageManager(env: NodeJS.ProcessEnv): Promise<PackageManager | undefined> {
  for (const manager of Object.keys(PACKAGE_MANAGERS) as PackageManager[]) if (await installed(manager, env.PATH)) return manager
  return undefined
}
