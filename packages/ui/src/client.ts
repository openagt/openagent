// Browser-safe entry for the dashboard client (#431). Only pure event projections live
// here — `formatRunEvent` and the run-view derivations — with no Node imports, so
// the client can import these at runtime without dragging the server barrel (sandbox,
// node:fs/http, …) into the browser bundle. Types come from the root entry.
export { isPublishPick, pickIn, publishes, takesBranch, type PublishPick } from './publish-levels.js'
export type { WorkPlace } from './works-in.js'
export { formatRunEvent } from './terminal.js'
export { actWords, byOpenAgent, isPerson, whoWords } from './by-words.js'
export { ACCENTS, accentOf, CODE_FONTS, DOCUMENT_FONTS, FONTS, fontFace, type Accent, type CodeFont, type DocumentFont, type Font } from './appearance.js'
// What every list calls a run, so the same run never goes by two names.
export { runName } from './run-name.js'
export { foldScreenRows } from './screens.js'
export { formatBytes } from './format-bytes.js'
export { errorMessage } from './error-message.js'
export { pickedIds } from './events.js'
export {
  sessionInfo,
  agentErrors,
  type SessionInfo,
  type AgentError,
} from './agent-view.js'
// The part of a run's log its page holds, and how two parts are joined.
export { NO_WINDOW, isPrompt, reachingBack, type CallDetail, type LogWindow, type LogWindowStart, type PromptEvent } from './log-window.js'
// Which questions a run still waits on: one rule for the run page and the daemon's own reads.
export { pendingChoices } from './open-choices.js'
// The identity of what waits on the person (#627). Pure, so the dashboard and its plugins share it
// with the item type rather than keeping a copy that drifts silently.
export { waitingKey } from './dashboard/keys.js'
export type { ProjectionRead } from './dashboard/projects.js'


// How long a run just started counts as starting, so the page and a Stop wait for it alike.
export { STARTING_AT_MOST_MS } from './starting.js'
export { ALL_PROJECTS, CARD_WIDTHS, arrangeCards, widthsFor, type CardPlace, type CardWidth, type LayoutCard, type OverviewLayouts } from './overview-layout.js'
