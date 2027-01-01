import { useCallback, type ReactNode } from 'react'
import { useViewsAt } from '@openagt/ui/module'
import { Views } from '@openagt/ui/module/sessions'
import type { UiChatPartAt, UiChatPartProps, UiPrChecksProps, UiSessionProps } from './places.js'
import { prStateOf } from './pr-marks.js'
import { PrChecksAt, TitledRows, type WorkRowPr } from './WorkRow.js'

// The parts of a session's page the modules draw (`chat.part`), and the marks of its pull requests' checks (`pr.checks`).

/** What a part of a session's page that failed is called. */
const PART_NAMES: Record<UiChatPartAt, string> = {
  work: "session's work",
  summary: 'session summary',
  labels: 'session labels',
  environment: "session's repos",
  activity: "session's activity",
}

/** The modules' parts of the session's page at `at`, in their order: the ones on in the session's project. */
export function ChatParts({ at, session }: { at: UiChatPartAt; session: UiChatPartProps }) {
  const views = useViewsAt('chat.part', session.projectId).filter(view => view.at === at)
  return <Views views={views} props={session} label={PART_NAMES[at]} />
}

/** The marks of a pull request's checks (`pr.checks`), of the modules on in the session's project. */
function ChecksMarks(props: UiPrChecksProps) {
  return <Views views={useViewsAt('pr.checks', props.projectId)} props={props} label="pull request checks" />
}

/** The session whose Changes rows are drawn inside: each row draws its pull request's checks (`pr.checks`) as the session's, after its number, and, `titled`, says its pull request's title (`TitledRows`). */
export function RowsOfSession({ session, titled = false, children }: { session: UiSessionProps; titled?: boolean; children: ReactNode }) {
  const { projectId, sessionId, working } = session
  const checksOf = useCallback((pr: WorkRowPr) => <ChecksMarks projectId={projectId} sessionId={sessionId} working={working} pr={{ ...pr, state: pr.state === undefined ? undefined : prStateOf(pr.state) }} />, [projectId, sessionId, working])
  return (
    <TitledRows.Provider value={titled}>
      <PrChecksAt.Provider value={checksOf}>{children}</PrChecksAt.Provider>
    </TitledRows.Provider>
  )
}
