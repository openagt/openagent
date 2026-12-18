export { IN_VM, runCommand } from './command.js'
export type { InstallIO } from './install.js'
// What the VM's set-up (`@openagt/safe`) puts on a computer the same way: services, packages, scripts run as the administrator.
export { DASHBOARD_PORT, answersAt, until } from './install.js'
export { unitWord } from './linux.js'
export { plist } from './mac.js'
export { installPackagesScript, packageManager, type PackageManager } from './packages.js'
export { installed, quoted, run, succeeds } from './run.js'
