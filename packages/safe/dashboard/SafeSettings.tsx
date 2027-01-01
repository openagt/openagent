import { useEffect, useState, type ReactNode } from 'react'
import { ChevronRight, RefreshCw } from 'lucide-react'
import { CodeWords, Badge, Button, FixPress, InlineMarkdown, Panel, PanelGroup, PanelRow, SavedSwitch, SettingsSection, Switch, cn, inPlace, useAttentionFixes, useModuleHost, usePolled } from '@openagt/ui/module'
import { VM_URL } from '../src/address.js'
import { server, type VmRead, type Warning, type WarningsRead } from './calls.js'
import { DeleteVmDialog, ResizeVmDialog, SetUpVmDialog } from './VmDialogs.js'
import { DOING_WORDS, STEP_WORDS } from './steps.js'
import { useWarnings } from './warnings.js'

// Settings › Safe: how this computer stands, the two switches (Safe Mode, the VM), then every
// warning, the critical ones first, each with how to end it, and "Check again".

/** How often the VM is read again: often while something is done with it. */
const VM_BUSY_MS = 1_500
const VM_MS = 10_000

export function SafeSettings() {
  const host = useModuleHost()
  const { read, looking, look, reload } = useWarnings()
  const [vmEvery, setVmEvery] = useState(VM_MS)
  const vm = usePolled<VmRead | null>(() => server(host).vm({}), null, vmEvery, [], { remember: 'safe:vm' })
  const busy = vm.value?.doing !== undefined
  useEffect(() => setVmEvery(busy ? VM_BUSY_MS : VM_MS), [busy])
  // Opened once: the first steps hint at it no more.
  useEffect(() => {
    if (read && !read.seen) void server(host).opened({}).catch(() => {})
  }, [read, host])
  const inVm = read?.vm === 'inside'
  return (
    <SettingsSection>
      <Status read={read} />
      <PanelGroup bare title="Protection">
        <Panel>
          {/* Switched on, everything is looked at now, SSH too; off, nothing new is asked. */}
          <SafeModeRow read={read} onSwitched={on => (on ? look() : reload())} />
          {inVm ? <InVmRow /> : <VmRow vm={vm.value} reload={vm.reload} />}
        </Panel>
        {read?.vm === 'on' && <AutomationsRow />}
      </PanelGroup>
      <Warnings read={read} looking={looking} look={look} reload={reload} />
    </SettingsSection>
  )
}

/**
 * While the VM is on, this computer's own automations still start agents here, outside it: Safe
 * switches nothing off, it recommends (they are the scheduler's, on its page Automations).
 */
function AutomationsRow() {
  const host = useModuleHost()
  return (
    <p className="mt-2 px-1 text-sm text-muted-foreground">
      Your automations on this computer still start agents outside the VM. We recommend switching them off on the{' '}
      <a href={host.pageHref('automations')} onClick={inPlace(() => host.openPage('automations'))} className="font-medium text-primary hover:underline">
        Automations
      </a>{' '}
      page and setting them up again in the VM.
    </p>
  )
}

/** How the computer stands, in one line at the top. */
function Status({ read }: { read: WarningsRead | null }) {
  if (!read) return <p className="h-6" aria-hidden />
  const critical = read.items.filter(item => item.critical).length
  const others = read.items.length - critical
  const [mark, words, tone] =
    critical > 0
      ? ['🛑', `${critical} critical warning${critical === 1 ? '' : 's'}`, 'text-danger']
      : others > 0
        ? ['⚠️', `${others} warning${others === 1 ? '' : 's'}`, 'text-warning']
        : read.whole
          ? ['✅', 'No warnings', 'text-success']
          : ['⚠️', 'Not everything could be checked', 'text-warning']
  return (
    <p role="status" className={cn('flex items-center gap-2 text-base font-semibold', tone)}>
      <span aria-hidden>{mark}</span>
      {words}
    </p>
  )
}

/** A row of the switches: what it is and does, its switch at the right, and what it holds under it. */
function SwitchRow({ label, description, control, under }: { label: string; description: ReactNode; control: ReactNode; under?: ReactNode }) {
  return (
    <li aria-label={label} className="relative px-4 py-3 before:absolute before:top-0 before:right-4 before:left-4 before:h-px not-first:before:bg-hairline">
      <div className="flex items-start gap-4">
        <div className="min-w-0 flex-1 space-y-1">
          <p className="text-sm font-medium">{label}</p>
          <div className="text-sm text-muted-foreground">{description}</div>
        </div>
        {control}
      </div>
      {under}
    </li>
  )
}

function SafeModeRow({ read, onSwitched }: { read: WarningsRead | null; onSwitched: (on: boolean) => Promise<void> }) {
  const host = useModuleHost()
  const [saving, setSaving] = useState<boolean>()
  const [failed, setFailed] = useState<string>()
  const switchTo = async (on: boolean) => {
    setSaving(on)
    setFailed(undefined)
    const done = await server(host).setSafeMode({ on }).catch((err: unknown) => ({ ok: false as const, error: err instanceof Error ? err.message : String(err) }))
    if (!done.ok) setFailed(done.error)
    else await onSwitched(on)
    setSaving(undefined)
    return done
  }
  return (
    <SwitchRow
      label="Safe Mode"
      description="Shows a red bar on every page while your agents can access your personal accounts. It only warns: nothing is blocked."
      control={<SavedSwitch checked={saving ?? read?.safeMode ?? false} disabled={read === null || saving !== undefined} onSwitch={switchTo} aria-label="Safe Mode" className="mt-0.5" />}
      under={failed !== undefined && <p role="alert" className="mt-2 text-xs text-danger"><CodeWords text={failed} /></p>}
    />
  )
}

function InVmRow() {
  return (
    <li aria-label="VM" className="relative px-4 py-3 before:absolute before:top-0 before:right-4 before:left-4 before:h-px not-first:before:bg-hairline">
      <p className="text-sm font-medium">VM</p>
      <p className="mt-1 text-sm text-muted-foreground">This OpenAgent runs in a VM: its agents can't reach the files, logins or programs of the computer that runs the VM.</p>
    </li>
  )
}

/** The VM: its switch, how it stands, and its presses. */
function VmRow({ vm, reload }: { vm: VmRead | null; reload: () => Promise<void> }) {
  const host = useModuleHost()
  const [dialog, setDialog] = useState<'set up' | 'resize' | 'delete'>()
  // A set-up that runs, started here or in a terminal, shows in the dialog until it is closed: it goes on, its step in the row.
  const [closed, setClosed] = useState(false)
  const [failed, setFailed] = useState<string>()
  const press = async (go: () => Promise<{ ok: true } | { ok: false; error: string }>) => {
    setFailed(undefined)
    const done = await go().catch((err: unknown) => ({ ok: false as const, error: err instanceof Error ? err.message : String(err) }))
    if (!done.ok) setFailed(done.error)
    await reload()
  }
  // A failed set-up says why in its dialog.
  const error = failed ?? (vm?.failed && vm.failed.what !== 'set up' ? `Could not ${vm.failed.what} the VM: ${vm.failed.words}` : undefined)
  const has = vm !== null && vm.vm !== 'none'
  const doing = vm?.doing
  const on = vm?.vm === 'on'
  const switchTo = (next: boolean) => (has ? void press(() => (next ? server(host).start({}) : server(host).stop({}))) : next && setDialog('set up'))
  const settingUp = doing?.what === 'set up'
  const shown = dialog === 'set up' || (settingUp && !closed)
  return (
    <SwitchRow
      label="VM"
      description={
        <>
          <p>👉 Run your agents in a Virtual Computer to protect your personal data.</p>
          <p className="mt-1 text-xs">Not needed if this computer is only for your agents.</p>
        </>
      }
      // Starting and stopping it is no setting that is saved: its line says how it stands.
      control={<Switch checked={on || shown || settingUp} disabled={vm === null || doing !== undefined} onCheckedChange={next => switchTo(next === true)} aria-label="VM" className="mt-0.5" />}
      under={
        <>
          {vm && (has || settingUp) && <VmLine vm={vm} />}
          {has && (
            <div className="mt-3 flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" disabled={doing !== undefined} onClick={() => void press(() => (on ? server(host).stop({}) : server(host).start({})))}>
                {on ? 'Stop' : 'Start'}
              </Button>
              <Button size="sm" variant="secondary" disabled={doing !== undefined} onClick={() => setDialog('resize')}>
                Resize
              </Button>
              <Button size="sm" variant="secondary" className="text-danger" disabled={doing !== undefined} onClick={() => setDialog('delete')}>
                Delete
              </Button>
            </div>
          )}
          {error !== undefined && (
            <p role="alert" className="mt-2 text-xs text-danger">
              <CodeWords text={error} />
            </p>
          )}
          {vm && (
            <SetUpVmDialog
              open={shown}
              vm={vm}
              reload={reload}
              onClose={() => {
                setDialog(undefined)
                setClosed(true)
              }}
            />
          )}
          {vm?.size && dialog === 'resize' && <ResizeVmDialog vm={vm} size={vm.size} reload={reload} onClose={() => setDialog(undefined)} />}
          {dialog === 'delete' && <DeleteVmDialog reload={reload} onClose={() => setDialog(undefined)} />}
        </>
      }
    />
  )
}

/** How the VM stands, in a line. */
function VmLine({ vm }: { vm: VmRead }) {
  const size = vm.size && `${vm.size.cpus} CPU${vm.size.cpus === 1 ? '' : 's'}, ${vm.size.memory} GB of memory, up to ${vm.size.disk} GB of disk`
  const [tone, words] =
    vm.doing !== undefined
      ? ['info' as const, vm.doing.step ? STEP_WORDS[vm.doing.step] : DOING_WORDS[vm.doing.what]]
      : vm.vm === 'off'
        ? ['neutral' as const, 'Stopped']
        : vm.answers
          ? ['success' as const, 'Running']
          : ['warning' as const, 'Starting, or not answering']
  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
      <Badge tone={tone}>{words}</Badge>
      {size && <span>{size}</span>}
      {vm.vm === 'on' && vm.answers && (
        <a href={VM_URL} target="_blank" rel="noreferrer" className="font-medium text-primary hover:underline">
          Open the VM
        </a>
      )}
    </div>
  )
}

/** Every warning, the critical ones first, and "Check again". */
function Warnings({ read, looking, look, reload }: { read: WarningsRead | null; looking: boolean; look: () => Promise<void>; reload: () => Promise<void> }) {
  const items = [...(read?.items ?? [])].sort((a, b) => Number(b.critical === true) - Number(a.critical === true))
  return (
    <PanelGroup
      bare
      title="Warnings"
      action={
        <Button size="sm" variant="secondary" loading={looking} onClick={() => void look()}>
          {!looking && <RefreshCw className="size-3.5" aria-hidden />}
          Check again
        </Button>
      }
    >
      <p className="-mt-1 mb-2 text-sm text-muted-foreground">What your agents can access.</p>
      <Panel>
        {items.length === 0 ? (
          <li className="px-4 py-3 text-sm text-muted-foreground">
            {read === null ? 'Reading…' : read.whole ? 'Nothing was found that your agents should not reach.' : 'A check failed. Try “Check again”.'}
          </li>
        ) : (
          items.map(item => <WarningRow key={item.id} item={item} reload={reload} />)
        )}
      </Panel>
    </PanelGroup>
  )
}

/** A warning, with its fix; once a fix is done, the warnings are read again, so one it ended goes. */
function WarningRow({ item, reload }: { item: Warning; reload: () => Promise<void> }) {
  const [open, setOpen] = useState(false)
  const { fixOf, hrefOf, pending, overlay } = useAttentionFixes(undefined, result => void (result.ok && reload()))
  const fix = fixOf({ ...item, module: 'safe' })
  return (
    <PanelRow
      aria-label={item.words}
      title={
        <span className="flex flex-wrap items-center gap-2 whitespace-normal">
          {item.critical && <Badge tone="danger">Critical</Badge>}
          <span className="min-w-0">
            <InlineMarkdown text={item.words} />
          </span>
        </span>
      }
      under={
        <>
          {item.detail !== undefined && (
            <span className="mt-1 block text-muted-foreground">
              <InlineMarkdown text={item.detail} />
            </span>
          )}
          {item.list && item.list.length > 0 && (
            <>
              <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="mt-1 inline-flex items-center gap-1 text-muted-foreground hover:text-foreground">
                <ChevronRight className={cn('size-3.5 transition-transform', open && 'rotate-90')} aria-hidden />
                {open ? 'Hide' : `Show ${item.list.length === 1 ? 'it' : `all ${item.list.length}`}`}
              </button>
              {open && <RepoTable repos={item.list} />}
            </>
          )}
          {overlay}
        </>
      }
      actions={
        fix && item.fix ? (
          <FixPress size="sm" variant="secondary" loading={pending} fix={fix} href={hrefOf({ ...item, module: 'safe' })}>
            {item.fix.label}
          </FixPress>
        ) : undefined
      }
    />
  )
}

/**
 * The repositories an account was given, a row each: its name, who can see it, and what agents can
 * do in it, each in a word under its column's heading, an emoji before it (as #2966 asked).
 */
function RepoTable({ repos }: { repos: NonNullable<Warning['list']> }) {
  const cell = 'py-0.5 pr-4 align-top'
  return (
    <table className="mt-1 ml-5 text-left">
      <thead className="text-faint-foreground">
        <tr>
          {['Repo', 'Repo visibility', 'Agent access'].map(heading => (
            <th key={heading} scope="col" className={cn(cell, 'font-medium whitespace-nowrap')}>
              {heading}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {repos.map(repo => (
          <tr key={repo.name}>
            <td className={cn(cell, 'font-mono break-all')}>{repo.name}</td>
            <td className={cn(cell, 'whitespace-nowrap')}>
              <span aria-hidden>{repo.private ? '🔒' : '🌐'}</span> {repo.private ? 'Private' : 'Public'}
            </td>
            <td className={cn(cell, 'whitespace-nowrap')}>
              <span aria-hidden>{repo.writes ? '✏️' : '👀'}</span> {repo.writes ? 'Read and write' : 'Read only'}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
