import { useRef, useState } from 'react'
import type { CleanupReport } from '@openagt/plugins'
import { CodeWords, AlertDialog, BACKDROP_CLASS, Button, Checkbox, cn, DIALOG_POPUP_CLASS, DIALOG_PRESSES_CLASS, projectsChanged, useAction, useModuleHost, useProjectLabel, useProjects, type UiActionResult } from '@openagt/ui/module'
import { removeProject } from './calls.js'

/** The question and its report alike: the dialog every question has, its own width on a wide screen. */
const POPUP = cn(DIALOG_POPUP_CLASS, 'overflow-y-auto md:w-[min(28rem,calc(100vw-2rem))]')

// "Remove project…" (`project.menu`), asked first. Removing removes the project from the list and
// deletes nothing, unless the person ticks the box: then OpenAgent's own files in the folder go too.
// Once it is off the list the dialog says it is done, with the box ticked what went and what stayed,
// and Done tells the shell, which leaves the project's page for every project's. The box is never
// ticked for them, and what it deletes is said the moment it is ticked, not after.
export function RemoveProjectDialog({ on: { projectId }, onDone }: { on: { projectId: string }; onDone(result?: UiActionResult): void }) {
  const host = useModuleHost()
  const [files, setFiles] = useState(false)
  const [removed, setRemoved] = useState<{ report?: CleanupReport } | null>(null)
  const { busy, error, run } = useAction()
  // It opens on Cancel, as the other confirmations do, never on the box that widens the deletion.
  const cancel = useRef<HTMLButtonElement>(null)
  const project = useProjects().find(one => one.id === projectId)
  const label = useProjectLabel()(projectId, project?.name ?? '')

  const remove = (): void => {
    void run(() => removeProject(host, projectId, files), 'Could not remove the project.').then(outcome => {
      if (!outcome.ok) return
      const cleanup = outcome.value.cleanup
      setRemoved(cleanup ? { report: cleanup } : {})
    })
  }
  // Told once Done is pressed, so the page under the report stays until then.
  const done = (): void => {
    if (removed === null) return onDone()
    projectsChanged({ removed: projectId })
    onDone({ ok: true })
  }

  if (removed !== null) return <RemovedReport report={removed.report} onDone={done} />
  return (
    <AlertDialog.Root
      open
      onOpenChange={next => {
        // Never closed while the removal runs.
        if (busy || next) return
        onDone()
      }}
    >
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className={BACKDROP_CLASS} />
        <AlertDialog.Popup data-overlay="question" initialFocus={cancel} className={POPUP}>
          <AlertDialog.Title className="text-base font-semibold">{label ? `Remove the project ${label}?` : 'Remove this project?'}</AlertDialog.Title>
          <AlertDialog.Description className="mt-2 text-sm text-muted-foreground">
            {files ? 'Your files and your commits stay.' : 'Nothing in its folder is deleted, and adding the folder again brings its sessions back.'} What you set in its General settings, such as its name and logo, is lost.
          </AlertDialog.Description>
          <label className="mt-4 flex cursor-pointer items-start gap-2 text-sm text-foreground">
            <Checkbox checked={files} onCheckedChange={checked => setFiles(checked === true)} disabled={busy} className="mt-0.5" />
            <span>Also delete what OpenAgent keeps for this project</span>
          </label>
          {files && (
            // 12 at its sides; 8 above and under, which the lines' leading brings to the sides' 12.
            <div className="mt-3 rounded-md border border-hairline px-3 py-2 text-sm text-muted-foreground">
              {/* What it comes to first, on a line of its own; what it deletes under it. */}
              <p className="text-foreground">This deletes forever:</p>
              <p className="mt-1">the project&rsquo;s sessions and their logs, its tickets and designs, and OpenAgent&rsquo;s hidden folders in the project.</p>
              <p className="mt-2">The folder of a session with uncommitted work is kept. You then see what was deleted and what was kept.</p>
            </div>
          )}
          {error && <p role="alert" className="mt-3 text-sm text-danger"><CodeWords text={error} /></p>}
          <div className={cn('mt-6 flex justify-end gap-2', DIALOG_PRESSES_CLASS)}>
            <AlertDialog.Close
              ref={cancel}
              render={
                <Button variant="secondary" disabled={busy}>
                  Cancel
                </Button>
              }
            />
            <Button variant="destructive" loading={busy} onClick={remove}>
              {busy ? 'Removing…' : files ? 'Remove and delete' : 'Remove'}
            </Button>
          </div>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  )
}

/** "Project removed": what the removal did, with the box ticked what happened to OpenAgent's files in the folder, until Done. */
function RemovedReport({ report, onDone }: { report: CleanupReport | undefined; onDone: () => void }) {
  const done = useRef<HTMLButtonElement>(null)
  // Closed first, which hands the keyboard on, and only then done: the shell takes the dialog away.
  const [open, setOpen] = useState(true)
  return (
    <AlertDialog.Root open={open} onOpenChange={next => next || setOpen(false)} onOpenChangeComplete={next => next || onDone()}>
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className={BACKDROP_CLASS} />
        {/* The menu that opened the question is gone with the project: the project picker, where the next project is picked, takes the focus. */}
        <AlertDialog.Popup data-overlay="question" initialFocus={done} finalFocus={() => document.querySelector<HTMLElement>('[data-project-picker]')} className={POPUP}>
          <AlertDialog.Title className="text-base font-semibold">Project removed</AlertDialog.Title>
          {report ? (
            <>
              <AlertDialog.Description className="mt-2 text-sm text-muted-foreground">
                This is what was deleted and what was kept.
              </AlertDialog.Description>
              <ReportList title="Deleted" empty="Nothing" lines={report.removed} />
              {report.kept.length > 0 && <ReportList title="Kept" lines={report.kept.map(kept => `${kept.path}: ${kept.reason}`)} />}
              {report.failed.length > 0 && <ReportList title="Could not be deleted" lines={report.failed} danger />}
            </>
          ) : (
            <AlertDialog.Description className="mt-2 text-sm text-muted-foreground">
              Nothing in its folder was deleted. Add the folder again to bring its sessions back.
            </AlertDialog.Description>
          )}
          <div className={cn('mt-6 flex justify-end', DIALOG_PRESSES_CLASS)}>
            <AlertDialog.Close ref={done} render={<Button>Done</Button>} />
          </div>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  )
}

function ReportList({ title, lines, empty, danger = false }: { title: string; lines: string[]; empty?: string; danger?: boolean }) {
  return (
    <div className="mt-4 text-sm">
      <p className={cn('font-medium', danger ? 'text-danger' : 'text-foreground')}>{title}</p>
      {lines.length === 0 ? (
        <p className="mt-1 text-muted-foreground">{empty}</p>
      ) : (
        <ul className="mt-1 space-y-1 font-mono text-xs text-muted-foreground">
          {lines.map(line => (
            <li key={line} className="break-words">
              {line}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
