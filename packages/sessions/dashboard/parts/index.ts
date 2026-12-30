// `@openagt/sessions/parts`: the parts of a session that other packages' pages show too, such as its
// state's mark and its menu in the sidebar's list, and the places other packages fill on its page (`places.ts`),
// with what they are drawn with. A package whose dashboard part imports it depends
// on `@openagt/sessions`, and bundles none of it: the page has one copy, which every package shares
// (`exports["./parts"]`, `packages/ui/src/dashboard/page.ts`). This package's own pages import it by
// that name too, so they share that copy.
export { useCodingAgentAccounts, type CodingAgentAccount } from './accounts.js'
export { ClaudeLogo, CodexLogo } from '../logos.js'
export { agentLabel, awaitingName } from './agent-label.js'
export { BoxMenu, useBoxMenu } from './BoxMenu.js'
export { ComposerControls, type ControlBox } from './ComposerControls.js'
export { ChatParts, RowsOfRun } from './ChatParts.js'
export { ActivityPart, EnvironmentRow, repoPath } from './EnvironmentRow.js'
export { HandoffOffers, usePressSaid } from './HandoffOffers.js'
export { AutoMenu, autoPickIn, autoSaid, IN_FOLDER, levelsWithFolder, useAutoLevels, type AutoLevel } from './AutoMenu.js'
export { agentLogKey, readAgentLogAhead } from './agent-log.js'
export { agentOf, anyModelName, cappedWindow, modelContextWindow, modelName, useAgents, useCodingAgents, useNamesRuns, useRunCalls, type AgentOffered, type CodingAgent } from './agents.js'
export { effortLabel } from './effort.js'
export { readActivity, readAgents, type ActivityItem, type ActivityRead, type ModuleAgent, type ModuleAgentsWanted } from './lists.js'
export { usePinnedRuns } from './pinned-runs.js'
export type {
  UiAccountConnectProps,
  UiAccountProps,
  UiAccountsAddProps,
  UiCallProps,
  UiCardAccount,
  UiChatPartAt,
  UiChatPartProps,
  UiComposerControlProps,
  UiComposerIn,
  UiContext,
  UiControlSaid,
  UiMenuEntry,
  UiMessageProps,
  UiPaneProps,
  UiPrChecksProps,
  UiPrompt,
  UiPromptCard,
  UiPromptCardLine,
  UiPromptCardPlace,
  UiPromptCards,
  UiPromptSaveProps,
  UiRunProps,
  UiSaidEntry,
} from './places.js'
export { PR_MARKS, partPrs, prStateOf, runPrs, type RunPr } from './pr-marks.js'
export { RevealedTitle } from './RevealedTitle.js'
export { inBackground, runCell, runLineTone, runSaid, runState, runTone, runWord, STATE_GROUPS, stateGroupOf } from './run-words.js'
export { runName } from './run-name.js'
export { RunMark } from './RunMark.js'
export { sendToScreen, watchScreen } from './screen.js'
export { readSessionMenuAhead } from './session-menu-facts.js'
export { SetupChip, SetupGroup, SetupLine, SetupLoading, SetupPress, SetupRow, SetupRows, SetupSaid, usePickClass, useRowSaves, type SessionSetup } from './SessionSetup.js'
export { SessionRowMenu, useSessionMenu, type MenuAt } from './SessionMenu.js'
export { readSessionAhead, useRun } from './use-run.js'
export { useStop } from './use-stop.js'
export { OpenChanges, WorkRow, WorkRowPlace } from './WorkRow.js'
