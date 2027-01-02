// `@openagt/sessions/parts`: the parts of a session that other packages' pages show too, such as its
// state's mark and its menu in the sidebar's list, and the places other packages fill on its page (`places.ts`),
// with what they are drawn with. A package whose dashboard part imports it depends
// on `@openagt/sessions`, and bundles none of it: the page has one copy, which every package shares
// (`exports["./parts"]`, `packages/ui/src/dashboard/page.ts`). This package's own pages import it by
// that name too, so they share that copy.
export { useAgentProviderAccounts, type AgentProviderAccount } from './accounts.js'
export { sessionLabel, awaitingName } from './session-label.js'
export { BoxMenu, useBoxMenu } from './BoxMenu.js'
export { ComposerControls, type ControlBox } from './ComposerControls.js'
export { ChatParts, RowsOfSession } from './ChatParts.js'
export { ActivityPart, EnvironmentRow, repoPath } from './EnvironmentRow.js'
export { HandoffOffers, usePressSaid } from './HandoffOffers.js'
export { AutoMenu, autoPickIn, autoSaid, IN_FOLDER, levelsWithFolder, useAutoLevels, type AutoLevel } from './AutoMenu.js'
export { sessionLogKey, readSessionLogAhead } from './session-log.js'
export { agentOf, anyModelName, cappedWindow, modelContextWindow, modelName, useAgents, useAgentProviders, useNamesSessions, useSessionCalls, type AgentOffered, type AgentProvider } from './agents.js'
export { effortLabel } from './effort.js'
export { InstallAgent, InstallMissing } from './InstallAgent.js'
export { readActivity, readSessions, type ActivityItem, type ActivityRead, type ModuleSession, type ModuleSessionsWanted } from './lists.js'
export { usePinnedSessions } from './pinned-sessions.js'
export type {
  UiCallProps,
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
  UiSessionProps,
  UiSaidEntry,
} from './places.js'
export { PR_MARKS, partPrs, prStateOf, sessionPrs, type SessionPr } from './pr-marks.js'
export { RevealedTitle } from './RevealedTitle.js'
export { inBackground, sessionCell, sessionLineTone, sessionSaid, sessionState, sessionTone, sessionWord, STATE_GROUPS, stateGroupOf } from './session-words.js'
export { sessionName } from './session-name.js'
export { SessionMark } from './SessionMark.js'
export { sendToScreen, watchScreen } from './screen.js'
export { readSessionMenuAhead } from './session-menu-facts.js'
export { SetupChip, SetupGroup, SetupLine, SetupLoading, SetupPress, SetupRow, SetupRows, SetupSaid, usePickClass, useRowSaves, type SessionSetup } from './SessionSetup.js'
export { SessionRowMenu, useSessionMenu, type MenuAt } from './SessionMenu.js'
export { readSessionAhead, useSession } from './use-session.js'
export { useStop } from './use-stop.js'
export { OpenChanges, WorkRow, WorkRowPlace } from './WorkRow.js'
