import { serverPart, type ModuleHost } from '../module/index.js'
import { runModuleCommand } from '../rpc/modules.js'
import { joinLive } from './live.js'

/** What the dashboard knows about the module it is serving: every service but the commands and the reads, which it binds to the package. `openPane` takes a pane as every module's are named: `<package>/<id>`. */
export type ModuleHostBase = Omit<ModuleHost, 'runSession' | 'act' | 'call' | 'callComputer' | 'live'>

/** The host for one module: the dashboard's services, and its commands and panes bound to the module's own package. */
export function moduleHost(base: ModuleHostBase): ModuleHost {
  return {
    ...base,
    runSession: (projectId, args, command) => runModuleCommand(projectId, base.package, args, command),
    act: (projectId, args, command, input) => runModuleCommand(projectId, base.package, args, command, input),
    ...serverPart(base.package),
    live: (projectId, name, room) => joinLive(base.package, name, projectId, room),
    openPane: (projectId, sessionId, pane) => base.openPane(projectId, sessionId, `${base.package}/${pane}`),
  }
}
