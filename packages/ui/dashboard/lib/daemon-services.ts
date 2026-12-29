import type { HostServices } from './host-services.js'
import { sendToScreen, watchScreen } from './screen.js'

// The shell's services for modules (#1774) that are questions for the daemon: a run's live
// screen. They need nothing of the page
// on screen, so they are the same for the page's life; the shell adds to them the ones that do,
// which navigate, or start or stop a run.

/** The services only the shell can give: they go somewhere on the page, or are the sessions module's (`ui.sessions`). */
type ShellServices = 'openAgent' | 'agentHref' | 'openPage' | 'pageHref' | 'openProject' | 'projectHref' | 'adjustPage' | 'backToPage' | 'openSettings' | 'settingsHref' | 'startRun' | 'stopRun' | 'configureRun' | 'openPane'

export const DAEMON_SERVICES: Omit<HostServices, ShellServices> = {
  watchScreen,
  sendToScreen,
}
