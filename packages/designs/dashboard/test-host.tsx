import { vi } from 'vitest'
import type { ModuleAgent, ModuleCallResult, ModuleHost } from '@openagt/ui/module'
import { fakeHost } from '@openagt/ui/module/testing'
import type { Design, DesignRead } from '../src/design.js'

// A host whose server part answers as a project holding the designs given, and whose runs are the ones given.

const board = (file: string, title: string, x = 0) => ({ file, title, x, y: 0, w: 1280, h: 800 })

/** A design as the server lists it. */
export function listed(folder: string, design: Partial<Design> & { title: string }, more: Partial<DesignRead> = {}): DesignRead {
  return {
    folder,
    design: { status: 'open', boards: [board('today.html', 'Today'), board('a.html', 'A · Side', 1400)], ...design },
    written: { 'today.html': 's1', 'a.html': 's2' },
    ...more,
  }
}

/** A host of the designs' module, its server answering by `answer`, its runs `agents`. */
export function designsHost(answer: (name: string, input: Record<string, unknown>) => unknown, agents: ModuleAgent[] = [], more: Partial<ModuleHost> = {}) {
  const call = vi.fn(async (_projectId: string, name: string, input: object): Promise<ModuleCallResult> => ({ ok: true, output: answer(name, input as Record<string, unknown>) ?? (name === 'comments' || name === 'people' ? [] : null) }))
  return fakeHost('@openagt/designs', { call, agents: async () => agents, ...more })
}
