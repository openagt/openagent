// `@openagt/automations/browser`: what browser-side code uses of automations, with nothing of Node in it: the
// page the automations are switched on, and what the page reads of the state and the paces.
export { AUTOMATIONS_PAGE, switchedOnByOf, type SwitchedOnBy } from './automation-picks.js'
export { AGENTS, AGENT_LABELS, AGENT_SKILLS_DIRS, DEFAULT_AGENT, DEFAULT_PUBLISH, MAX_AGENTS, MAX_NAME, OWN_AUTOMATIONS_DIR, TICK_MS, isAgent, isAgents, isAutomationName, isTime, skillsDirsOf, type AgentName } from './names.js'
export { MAX_COUNT, PACE_UNITS, dueFrom, paceInForce, parseInterval, parseTimeOfDay, takesTimeOfDay, type PacePick, type PaceUnit } from './pace.js'
export type { PublishPick, TickDecision } from './state.js'
