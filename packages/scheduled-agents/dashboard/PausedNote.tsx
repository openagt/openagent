import { useState } from 'react'
import { Button, NO_PROJECT, useModuleHost } from '@openagt/ui/module'
import { server } from './schedulers.js'

/**
 * Why no automation starts on this computer while its VM is on, and the press that lets them start
 * again: one for every project, as the pause is the computer's.
 */
export function PausedNote({ onResumed, className }: { onResumed: () => Promise<void>; className?: string }) {
  const host = useModuleHost()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string>()
  const resume = async (): Promise<void> => {
    setBusy(true)
    setFailed(undefined)
    try {
      await server(host).resumePaused(NO_PROJECT, {})
      await onResumed()
    } catch (err) {
      setFailed(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div role="note" aria-label="Automations are paused" className={className}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
        <p className="min-w-0">Automations are paused on this computer: your agents run in the VM now.</p>
        <Button size="sm" variant="secondary" loading={busy} onClick={() => void resume()}>
          Switch back on
        </Button>
      </div>
      {failed !== undefined && (
        <p role="alert" className="mt-1 text-xs text-danger">
          {failed}
        </p>
      )}
    </div>
  )
}
