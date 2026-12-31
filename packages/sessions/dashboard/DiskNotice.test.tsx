import { afterEach, expect, test, vi } from 'vitest'
import { cleanup, screen, waitFor } from '@testing-library/react'
import { forgetRemembered, type ModuleCallResult } from '@openagt/ui/module'
import { fakeHost, renderWithHost } from '@openagt/ui/module/testing'
import type { LowDisk } from '../src/in-dashboard/disk.js'
import { DiskNotice, lowDiskSaid } from './DiskNotice.js'

// The Overview's notice of a disk almost full (#2608), with what each project's checkouts take there.

const GB = 1024 ** 3
const LOW: LowDisk = { path: '/home/me/shop', totalBytes: 132 * GB, freeBytes: 9 * GB, checkouts: [{ name: 'openagent', bytes: 1.7 * GB }, { name: 'ticket-platform', bytes: 234 * 1024 ** 2 }] }

function shown(disks: LowDisk[]) {
  const callComputer = vi.fn(async (name: string): Promise<ModuleCallResult> => (name === 'lowDisk' ? { ok: true, output: disks } : { ok: false, error: `no ${name}` }))
  return { callComputer, ...renderWithHost(<DiskNotice projects={[]} />, fakeHost('@openagt/sessions', { callComputer })) }
}

afterEach(() => {
  cleanup()
  forgetRemembered()
})

test('it says how full the disk is, what is left, and what each project\'s checkouts take there', async () => {
  expect(lowDiskSaid(LOW)).toBe('The disk holding /home/me/shop is 93% full: 9 GB left. Session folders: openagent 1.7 GB, ticket-platform 234 MB.')
  expect(lowDiskSaid({ ...LOW, checkouts: [] })).toBe('The disk holding /home/me/shop is 93% full: 9 GB left.')
  shown([LOW])
  expect((await screen.findByRole('status')).textContent).toBe(lowDiskSaid(LOW))
})

test('nothing is drawn while every disk has room', async () => {
  const { callComputer, container } = shown([])
  await waitFor(() => expect(callComputer).toHaveBeenCalled())
  expect(container.textContent).toBe('')
})
