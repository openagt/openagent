import { useCallback, useEffect, useMemo, useState } from 'react'
import { computerRpcClient, useModuleHost, usePolled, type UiRailPressProps } from '@openagt/ui/module'
import { browserOf, seenLine, type Seen } from '../src/body.js'
import type { Account } from '../src/server.js'
import { AreaPicker } from './AreaPicker.js'
import { capturePage, pngOf, type Area, type Picture } from './capture.js'
import { attachmentOf, dropped, EMPTY, type Attachment, type Draft } from './draft.js'
import { Editor } from './Editor.js'
import { flattened, type Mark } from './marks.js'
import { attachedWords, ReportPanel, type CaptureKind, type Posted } from './ReportPanel.js'
import { submit, type Ended, type Server } from './submit.js'

// What the rail's "Report a bug" press opens (`rail.press`, #2768): the report's panel, and over
// the page what a capture needs meanwhile: the picker of an area, then the editor the picture is
// drawn on before it is attached. The rail keeps this mounted while the panel is closed, so the
// draft here outlasts a close and a change of page, and a post under way goes on.

/** What is shown while the press is open: the panel, the picker of an area with the panel out of the way, or the editor over a picture taken. */
type Step = 'panel' | 'area' | { picture: Picture; label: string }

/** How often the account a report goes out as is read again while the panel is open: one may be added in another tab. */
const ACCOUNT_EVERY_MS = 60_000
/** How often the page's address is read while the panel is open: the dashboard changes it with no event. */
const PAGE_EVERY_MS = 500

/** The page shown, by its path: read again as the person goes from page to page with the panel open. */
function usePagePath(watching: boolean): string {
  const [path, setPath] = useState(() => window.location.pathname)
  useEffect(() => {
    if (!watching) return
    const read = () => setPath(window.location.pathname)
    read()
    const timer = setInterval(read, PAGE_EVERY_MS)
    return () => clearInterval(timer)
  }, [watching])
  return path
}

export function ReportPress({ open, onClose, opener }: UiRailPressProps) {
  const host = useModuleHost()
  const server = useMemo<Server>(() => computerRpcClient<typeof import('../src/server.js')>(host), [host])
  const [draft, setDraft] = useState<Draft>(EMPTY)
  const [step, setStep] = useState<Step>('panel')
  const [capturing, setCapturing] = useState(false)
  const [problem, setProblem] = useState<string | undefined>(undefined)
  const [posting, setPosting] = useState(false)
  const [failure, setFailure] = useState<(Ended & { state: 'failed' }) | undefined>(undefined)
  const [posted, setPosted] = useState<Posted | undefined>(undefined)
  const { value: account, reload: readAccount } = usePolled<Account | undefined>(open ? () => server.account({}) : null, undefined, ACCOUNT_EVERY_MS, [server, open])
  const page = usePagePath(open)
  // What the report says of where it was seen: sent as it is shown, so what is posted is what was read.
  const seen: Omit<Seen, 'version'> = { page, browser: browserOf(navigator.userAgent), window: `${window.innerWidth}×${window.innerHeight}` }

  // Closed in the middle of a capture, it opens on the report again; closed on a report that was posted, on a new one.
  useEffect(() => {
    if (open) return
    setStep('panel')
    if (posted) another()
  }, [open])

  const take = useCallback(async (area?: Area) => {
    setStep('panel')
    setCapturing(true)
    setProblem(undefined)
    try {
      setStep({ picture: await capturePage(area), label: area ? 'Area' : 'Page' })
    } catch (err) {
      setProblem(`The picture could not be taken: ${reason(err)}`)
    } finally {
      setCapturing(false)
    }
  }, [])
  const takePage = useCallback(() => void take(), [take])
  const leave = useCallback(() => setStep('panel'), [])
  /** The picture as it was drawn on becomes an attachment of the report. */
  const attach = async (picture: Picture, label: string, marks: Mark[]) => {
    setStep('panel')
    try {
      const attachment = attachmentOf('picture', label, await pngOf(flattened(picture, marks)))
      setDraft(was => ({ ...was, attachments: [...was.attachments, attachment] }))
    } catch (err) {
      setProblem(`The picture could not be attached: ${reason(err)}`)
    }
  }

  const capture = (kind: CaptureKind) => (kind === 'page' ? takePage() : setStep('area'))
  const remove = (attachment: Attachment) => {
    dropped(attachment)
    setDraft(was => ({ ...was, attachments: was.attachments.filter(each => each.id !== attachment.id) }))
  }
  /** Start a report anew: nothing of the last one is kept. */
  function another() {
    draft.attachments.forEach(dropped)
    setDraft(EMPTY)
    setPosted(undefined)
    setFailure(undefined)
    setProblem(undefined)
  }
  const post = async () => {
    setPosting(true)
    setFailure(undefined)
    const sent = draft
    const outcome = await submit(server, { title: sent.title, text: sent.text, ...seen }, sent.attachments)
    setPosting(false)
    if (outcome.state === 'failed') {
      setFailure(outcome)
      // What this computer can do may be why: the panel says it again as it is now.
      void readAccount()
      return
    }
    setPosted({ outcome, title: sent.title.trim(), attached: attachedWords(sent.attachments) })
    // Posted whole, nothing of it is kept; with something missing, its files stay to be added on the issue's page.
    if (outcome.missing === undefined) {
      sent.attachments.forEach(dropped)
      setDraft(EMPTY)
    }
  }

  if (!open) return null
  if (step === 'area') return <AreaPicker onTake={take} onPage={takePage} onLeave={leave} />
  if (step !== 'panel') return <Editor picture={step.picture} label={step.label} onAttach={marks => void attach(step.picture, step.label, marks)} onAgain={() => setStep('area')} />
  return (
    <ReportPanel
      draft={draft}
      onDraft={change => setDraft(was => ({ ...was, ...change }))}
      onCapture={capture}
      onRemove={remove}
      capturing={capturing}
      problem={problem}
      account={account}
      seen={seenLine({ ...seen, version: account?.version ?? '' }).replaceAll('`', '')}
      posting={posting}
      failure={failure}
      posted={posted}
      onPost={() => void post()}
      onAnother={another}
      opener={opener}
      onClose={onClose}
    />
  )
}

function reason(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
