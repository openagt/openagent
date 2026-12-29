import { useCallback, type ReactNode } from 'react'
import type { UiRunProps } from '@openagt/ui/module'
import { useViewsAt } from '@openagt/ui/module'
import { Views } from '@openagt/ui/module/sessions'
import type { UiChatPartAt, UiChatPartProps, UiPrChecksProps } from './places.js'
import { prStateOf } from './pr-marks.js'
import { PrChecksAt, type WorkRowPr } from './WorkRow.js'

// The parts of a session's page the modules draw (`chat.part`), and the marks of its pull requests' checks (`pr.checks`).

/** What a part of a run's page that failed is called. */
const PART_NAMES: Record<UiChatPartAt, string> = {
  work: "session's work",
  summary: 'run summary',
  labels: 'session labels',
  environment: "session's repos",
  activity: "session's activity",
}

/** The modules' parts of the run's page at `at`, in their order: the ones on in the run's project. */
export function ChatParts({ at, run }: { at: UiChatPartAt; run: UiChatPartProps }) {
  const views = useViewsAt('chat.part', run.projectId).filter(view => view.at === at)
  return <Views views={views} props={run} label={PART_NAMES[at]} />
}

/** The marks of a pull request's checks (`pr.checks`), of the modules on in the run's project. */
function ChecksMarks(props: UiPrChecksProps) {
  return <Views views={useViewsAt('pr.checks', props.projectId)} props={props} label="pull request checks" />
}

/** The run whose Changes rows are drawn inside: each row draws its pull request's checks (`pr.checks`) as the run's, after its number. */
export function RowsOfRun({ run, children }: { run: UiRunProps; children: ReactNode }) {
  const { projectId, agentId, working } = run
  const checksOf = useCallback((pr: WorkRowPr) => <ChecksMarks projectId={projectId} agentId={agentId} working={working} pr={{ ...pr, state: pr.state === undefined ? undefined : prStateOf(pr.state) }} />, [projectId, agentId, working])
  return <PrChecksAt.Provider value={checksOf}>{children}</PrChecksAt.Provider>
}
