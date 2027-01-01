import { HardDrive } from 'lucide-react'
import { formatBytes, useModuleHost, usePolled, type UiCardProps } from '@openagt/ui/module'
import type { LowDisk } from '../src/in-dashboard/disk.js'
import { server } from './reads.js'

// The Overview's notice of a disk almost full (#2608): one a project or the sessions work on, with
// under a tenth of it free or under 5 GB, and what each project's checkouts take there, since
// they stay while they hold work not merged. Nothing drawn while every disk has room.

/** How often the disks are read again: a `statfs` each, and the checkouts' last measure. */
const EVERY_MS = 5 * 60_000

const NONE: LowDisk[] = []

/** What the notice says of one disk: "The disk holding /home/me/shop is 93% full: 9 GB left. Session folders: shop 1.7 GB, site 234 MB." */
export function lowDiskSaid(disk: LowDisk): string {
  const full = Math.round((1 - disk.freeBytes / disk.totalBytes) * 100)
  const checkouts = disk.checkouts.length > 0 ? ` Session folders: ${disk.checkouts.map(one => `${one.name} ${formatBytes(one.bytes)}`).join(', ')}.` : ''
  return `The disk holding ${disk.path} is ${full}% full: ${formatBytes(disk.freeBytes)} left.${checkouts}`
}

export function DiskNotice(_props: UiCardProps) {
  const host = useModuleHost()
  const disks = usePolled<LowDisk[]>(() => server(host).lowDisk({}), NONE, EVERY_MS, [], { remember: 'sessions:low-disk' }).value
  if (disks.length === 0) return null
  return (
    <>
      {disks.map(disk => (
        <p key={disk.path} role="status" className="flex items-start gap-2 rounded-lg bg-muted px-4 py-2 text-sm text-muted-foreground">
          <HardDrive className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
          <span className="min-w-0 flex-1">{lowDiskSaid(disk)}</span>
        </p>
      ))}
    </>
  )
}
