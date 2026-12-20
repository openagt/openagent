import { useCallback, useEffect, useState } from 'react'
import type { UiRailPressProps } from '@openagt/ui/module'
import { AreaPicker } from './AreaPicker.js'
import { capturePage, pngOf, type Area, type Picture } from './capture.js'
import { attachmentOf, dropped, EMPTY, type Attachment, type Draft } from './draft.js'
import { Editor } from './Editor.js'
import { flattened, type Mark } from './marks.js'
import { ReportPanel, type CaptureKind } from './ReportPanel.js'

// What the rail's "Report a bug" press opens (`rail.press`, #2768): the report's panel, and over
// the page what a capture needs meanwhile: the picker of an area, then the editor the picture is
// drawn on before it is attached. The rail keeps this mounted while the panel is closed, so the
// draft here outlasts a close and a change of page.

/** What is shown while the press is open: the panel, the picker of an area with the panel out of the way, or the editor over a picture taken. */
type Step = 'panel' | 'area' | { picture: Picture; label: string }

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
      setStep({ picture: await capturePage(area), label: area ? 'Area' : 'Page' })
    } catch (err) {
      setProblem(`The picture could not be taken: ${reason(err)}`)
    } finally {
      setCapturing(false)
    }
  }, [])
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
  const takePage = useCallback(() => void take(), [take])
  const leave = useCallback(() => setStep('panel'), [])

  const capture = (kind: CaptureKind) => (kind === 'page' ? takePage() : setStep('area'))
  const remove = (attachment: Attachment) => {
    dropped(attachment)
    setDraft(was => ({ ...was, attachments: was.attachments.filter(each => each.id !== attachment.id) }))
  }

  if (!open) return null
  if (step === 'area') return <AreaPicker onTake={take} onPage={takePage} onLeave={leave} />
  if (step !== 'panel') return <Editor picture={step.picture} label={step.label} onAttach={marks => void attach(step.picture, step.label, marks)} onAgain={() => setStep('area')} />
  return <ReportPanel draft={draft} onDraft={change => setDraft(was => ({ ...was, ...change }))} onCapture={capture} onRemove={remove} capturing={capturing} problem={problem} opener={opener} onClose={onClose} />
}

function reason(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
