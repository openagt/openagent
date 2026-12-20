import { useCallback, useEffect, useState } from 'react'
import type { UiRailPressProps } from '@openagt/ui/module'
import { AreaPicker } from './AreaPicker.js'
import { capturePage, pngOf, type Area } from './capture.js'
import { attachmentOf, dropped, EMPTY, type Attachment, type Draft } from './draft.js'
import { ReportPanel, type CaptureKind } from './ReportPanel.js'

// What the rail's "Report a bug" press opens (`rail.press`, #2768): the report's panel, and over
// the page what a capture needs meanwhile. The rail keeps this mounted while the panel is closed,
// so the draft here outlasts a close and a change of page.

/** What is shown while the press is open: the panel, or the picker of an area with the panel out of the way. */
type Step = 'panel' | 'area'

export function ReportPress({ open, onClose, opener }: UiRailPressProps) {
  const [draft, setDraft] = useState<Draft>(EMPTY)
  const [step, setStep] = useState<Step>('panel')
  const [capturing, setCapturing] = useState(false)
  const [problem, setProblem] = useState<string | undefined>(undefined)

  // Closed in the middle of a capture, it opens on the report again.
  useEffect(() => {
    if (!open) setStep('panel')
  }, [open])

  const take = useCallback(async (area?: Area) => {
    setStep('panel')
    setCapturing(true)
    setProblem(undefined)
    try {
      const picture = await capturePage(area)
      const attachment = attachmentOf('picture', area ? 'Area' : 'Page', await pngOf(picture.canvas))
      setDraft(was => ({ ...was, attachments: [...was.attachments, attachment] }))
    } catch (err) {
      setProblem(`The picture could not be taken: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setCapturing(false)
    }
  }, [])
  const takePage = useCallback(() => void take(), [take])
  const leave = useCallback(() => setStep('panel'), [])

  const capture = (kind: CaptureKind) => (kind === 'page' ? takePage() : setStep('area'))
  const remove = (attachment: Attachment) => {
    dropped(attachment)
    setDraft(was => ({ ...was, attachments: was.attachments.filter(each => each.id !== attachment.id) }))
  }

  if (!open) return null
  if (step === 'area') return <AreaPicker onTake={take} onPage={takePage} onLeave={leave} />
  return <ReportPanel draft={draft} onDraft={change => setDraft(was => ({ ...was, ...change }))} onCapture={capture} onRemove={remove} capturing={capturing} problem={problem} opener={opener} onClose={onClose} />
}
