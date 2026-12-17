export { IN_VM, runCommand } from './command.js'
export type { InstallIO } from './install.js'
// What the VM's set-up (`@openagt/security`) puts on a computer the same way: services, packages, scripts run as the administrator.
export { answersAt, until } from './install.js'
export { DASHBOARD_PORT, quoted } from './address.js'
export { unitWord } from './linux.js'
export { plist } from './mac.js'
export { installPackagesScript, packageManager, type PackageManager } from './packages.js'
export { installed, run, succeeds } from './run.js'
