import { useState } from 'react'
import { Check, CircleAlert, Loader2 } from 'lucide-react'
import { Button, CopyButton, DIALOG_PRESSES_CLASS, Dialog, Input, Label, cn, useModuleHost, usePolled } from '@openagt/ui/module'
import { sizeAdvice, wrongSize, type VmSize } from '../src/size.js'
import { server, type Pressed, type SetUpAsks, type Step, type VmRead } from './calls.js'
import { STEP_WORDS } from './steps.js'

// The VM's popups: setting it up (its size, the password where one is asked, then its steps),
// resizing it, and deleting it, which first says the work in it that is pushed nowhere.

const INSTALL = 'npx @openagt/install'

const wordsOf = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/** What a press answered that threw. */
const failedWith = (err: unknown): Pressed => ({ ok: false, error: wordsOf(err) })

/** A read made once, as the popup opens: its answer, or why there is none. */
type Answer<T> = { value: T; error?: undefined } | { value?: undefined; error: string }

function useAnswer<T>(load: () => Promise<T>): Answer<T> | undefined {
  return usePolled(() => load().then((value): Answer<T> => ({ value }), (err: unknown): Answer<T> => ({ error: wordsOf(err) })), undefined, null, []).value
}

/** The set-up's popup: what it asks, then how it goes, then the VM. It goes on when closed. */
export function SetUpVmDialog({ open, vm, reload, onClose }: { open: boolean; vm: VmRead; reload: () => Promise<void>; onClose: () => void }) {
  return (
    <Dialog open={open} onOpenChange={next => !next && onClose()} title="Run your agents in a VM">
      {open && <SetUp vm={vm} reload={reload} onClose={onClose} />}
    </Dialog>
  )
}

function SetUp({ vm, reload, onClose }: { vm: VmRead; reload: () => Promise<void>; onClose: () => void }) {
  const close = (
    <div className={cn('flex justify-end', DIALOG_PRESSES_CLASS)}>
      <Button variant="ghost" onClick={onClose}>
        Close
      </Button>
    </div>
  )
  if (vm.unable) {
    return (
      <div className="space-y-3 text-sm">
        <p>{vm.unable.words.replace(`: run \`${INSTALL}\` in a terminal.`, '.')}</p>
        {vm.unable.install && (
          <p className="flex items-center gap-2">
            <code className="rounded-md bg-muted px-2 py-1 font-mono">{INSTALL}</code>
            <CopyButton text={INSTALL} label="Copy the command" />
          </p>
        )}
        {close}
      </div>
    )
  }
  if (vm.doing?.what === 'set up') return <Steps at={vm.doing.step}>{close}</Steps>
  if (vm.vm !== 'none') {
    return (
      <div className="space-y-3 text-sm">
        <p className="flex items-center gap-2 font-medium">
          <Check className="size-4 text-success" aria-hidden />
          The VM is on.
        </p>
        <p>OpenAgent in it is a fresh start: set it up there as you did here. It starts when you log in.</p>
        <p className="text-muted-foreground">OpenAgent on this computer stays at http://localhost:4200, its automations paused.</p>
        <div className={cn('flex justify-end gap-2', DIALOG_PRESSES_CLASS)}>
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
          <a href="https://openagent.build" target="_blank" rel="noreferrer" onClick={onClose} className="inline-flex h-9 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90">
            Open the VM
          </a>
        </div>
      </div>
    )
  }
  return <Asks vm={vm} reload={reload} onClose={onClose} failed={vm.failed?.what === 'set up' ? vm.failed.words : undefined} />
}

/** The size and the password, then the press that starts. */
function Asks({ vm, reload, onClose, failed }: { vm: VmRead; reload: () => Promise<void>; onClose: () => void; failed: string | undefined }) {
  const host = useModuleHost()
  const asks = useAnswer<SetUpAsks>(() => server(host).setUpAsks({}))
  const [size, setSize] = useState<VmSize>()
  const [password, setPassword] = useState('')
  const [pressed, setPressed] = useState<Pressed>()
  const [starting, setStarting] = useState(false)
  if (asks?.value === undefined) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        {asks?.error ?? (
          <>
            <Loader2 className="size-4 animate-spin" aria-hidden />
            Reading this computer…
          </>
        )}
      </p>
    )
  }
  const said = asks.value
  const picked = size ?? said.size
  const wrong = vm.room ? wrongSize(picked, vm.room) : undefined
  const advice = vm.room ? sizeAdvice(picked, vm.room) : undefined
  const start = async () => {
    setStarting(true)
    const done = await server(host).setUp({ size: picked, ...(said.password ? { password } : {}) }).catch(failedWith)
    setPressed(done)
    setPassword('')
    await reload()
    setStarting(false)
  }
  const error = pressed?.ok === false ? pressed.error : failed
  return (
    <form
      className="space-y-4 text-sm"
      onSubmit={event => {
        event.preventDefault()
        void start()
      }}
    >
      <p>OpenAgent sets up a Linux VM for all your projects, and installs itself in it. Nothing of this computer is shared with it: you start fresh there, and your agents can't reach your files, your logins or the programs on this computer.</p>
      <SizeFields size={picked} onChange={setSize} />
      {advice !== undefined && <p className="text-warning">{advice}</p>}
      {said.password && (
        <div className="space-y-1.5">
          <Label htmlFor="vm-password">Your password</Label>
          <Input id="vm-password" type="password" autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} />
          <p className="text-xs text-muted-foreground">{`As the administrator, once, to ${said.password.join(' and to ')}. It is not saved.`}</p>
        </div>
      )}
      {error !== undefined && (
        <p role="alert" className="flex items-start gap-2 text-danger">
          <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span className="min-w-0">{error}</span>
        </p>
      )}
      <div className={cn('flex justify-end gap-2', DIALOG_PRESSES_CLASS)}>
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" loading={starting} disabled={wrong !== undefined || (said.password !== undefined && password === '')}>
          Set up the VM
        </Button>
      </div>
      {wrong !== undefined && <p className="text-xs text-danger">{wrong}</p>}
    </form>
  )
}

/** How the set-up goes, its steps done, the one under way, and those to come. */
function Steps({ at, children }: { at: Step | undefined; children: React.ReactNode }) {
  const steps = Object.keys(STEP_WORDS) as Step[]
  const now = at === undefined ? 0 : steps.indexOf(at)
  return (
    <div className="space-y-3 text-sm">
      <ol className="space-y-2">
        {steps.map((step, index) => (
          <li key={step} aria-current={index === now ? 'step' : undefined} className={cn('flex items-center gap-2', index > now && 'text-muted-foreground')}>
            {index < now ? <Check className="size-4 text-success" aria-hidden /> : index === now ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <span aria-hidden className="size-4" />}
            {STEP_WORDS[step]}
          </li>
        ))}
      </ol>
      <p className="text-xs text-muted-foreground">This takes a few minutes. You can close this: it goes on.</p>
      {children}
    </div>
  )
}

function SizeFields({ size, onChange, least }: { size: VmSize; onChange: (size: VmSize) => void; least?: VmSize }) {
  const field = (key: keyof VmSize, label: string) => (
    <div className="space-y-1.5">
      <Label htmlFor={`vm-${key}`}>{label}</Label>
      <Input id={`vm-${key}`} type="number" inputMode="numeric" min={least?.[key] ?? 1} value={String(size[key])} onChange={event => onChange({ ...size, [key]: Number(event.target.value) })} />
    </div>
  )
  return (
    <div className="grid grid-cols-3 gap-3">
      {field('cpus', 'CPUs')}
      {field('memory', 'Memory (GB)')}
      {field('disk', 'Disk, up to (GB)')}
    </div>
  )
}

export function ResizeVmDialog({ vm, size, reload, onClose }: { vm: VmRead; size: VmSize; reload: () => Promise<void>; onClose: () => void }) {
  const host = useModuleHost()
  const [picked, setPicked] = useState(size)
  const [pressed, setPressed] = useState<Pressed>()
  const [busy, setBusy] = useState(false)
  const wrong = vm.room ? wrongSize(picked, vm.room, size) : undefined
  const advice = vm.room ? sizeAdvice(picked, vm.room) : undefined
  const resize = async () => {
    setBusy(true)
    const done = await server(host).resize({ size: picked }).catch(failedWith)
    setPressed(done)
    await reload()
    setBusy(false)
    if (done.ok) onClose()
  }
  return (
    <Dialog open onOpenChange={next => !next && onClose()} title="Resize the VM">
      <div className="space-y-4 text-sm">
        <SizeFields size={picked} onChange={setPicked} least={{ cpus: 1, memory: 1, disk: size.disk }} />
        {vm.vm === 'on' && <p className="text-muted-foreground">The VM stops for this, and starts again: your agents pause, and go on after.</p>}
        {advice !== undefined && <p className="text-warning">{advice}</p>}
        {(wrong ?? (pressed?.ok === false ? pressed.error : undefined)) !== undefined && <p role="alert" className="text-danger">{wrong ?? (pressed?.ok === false ? pressed.error : '')}</p>}
        <div className={cn('flex justify-end gap-2', DIALOG_PRESSES_CLASS)}>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={busy} disabled={wrong !== undefined} onClick={() => void resize()}>
            Resize
          </Button>
        </div>
      </div>
    </Dialog>
  )
}

export function DeleteVmDialog({ reload, onClose }: { reload: () => Promise<void>; onClose: () => void }) {
  const host = useModuleHost()
  const unpushed = useAnswer(() => server(host).unpushed({}))
  const [pressed, setPressed] = useState<Pressed>()
  const [busy, setBusy] = useState(false)
  const remove = async () => {
    setBusy(true)
    const done = await server(host).remove({}).catch(failedWith)
    setPressed(done)
    await reload()
    setBusy(false)
    if (done.ok) onClose()
  }
  const lines = unpushed?.value?.lines
  return (
    <Dialog open onOpenChange={next => !next && onClose()} title="Delete the VM?">
      <div className="space-y-3 text-sm">
        <p>The VM and everything in it are deleted: its projects, its sessions, its logins. Your agents run on this computer again.</p>
        {unpushed === undefined ? (
          <p className="flex items-center gap-2 text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden />
            Looking for work that isn't pushed…
          </p>
        ) : unpushed.error !== undefined ? (
          <p className="text-warning">{`Work that isn't pushed could not be listed: ${unpushed.error}`}</p>
        ) : lines === undefined ? (
          <p className="text-warning">The VM is stopped, so work in it that isn't pushed can't be listed. Start it first to see it.</p>
        ) : lines.length === 0 ? (
          <p className="text-muted-foreground">Everything in it is pushed.</p>
        ) : (
          <div role="alert">
            <p className="font-medium text-danger">Not pushed, and lost with it:</p>
            <ul className="mt-1 ml-5 list-disc">
              {lines.map(line => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>
        )}
        {pressed?.ok === false && <p role="alert" className="text-danger">{pressed.error}</p>}
        <div className={cn('flex justify-end gap-2', DIALOG_PRESSES_CLASS)}>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="destructive" loading={busy} disabled={unpushed === undefined} onClick={() => void remove()}>
            Delete the VM
          </Button>
        </div>
      </div>
    </Dialog>
  )
}
